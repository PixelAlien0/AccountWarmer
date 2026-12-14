"""Local faster-whisper transcription. The JSON file commits a complete JSON/SRT pair."""
import argparse
import json
import os
from pathlib import Path
import tempfile

from faster_whisper import WhisperModel

MODEL_CACHE = Path(__file__).resolve().parents[1] / "data" / "models"


def timestamp(seconds):
    seconds, ms = divmod(round(max(0, seconds) * 1000), 1000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02}:{minutes:02}:{seconds:02},{ms:03}"


def write_atomic(target, text):
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as tmp:
        tmp.write(text.encode("utf-8"))
    try:
        os.replace(tmp.name, target)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path, help="Output JSON path. SRT will share its stem.")
    parser.add_argument("--model", default="base")
    parser.add_argument("--device", choices=["cpu", "cuda"], default="cpu")
    args = parser.parse_args()
    options = dict(device=args.device, compute_type="int8" if args.device == "cpu" else "float16",
                   download_root=str(MODEL_CACHE))
    try:
        model = WhisperModel(args.model, local_files_only=True, **options)
    except OSError:
        model = WhisperModel(args.model, **options)
    segments, info = model.transcribe(str(args.input), word_timestamps=True, vad_filter=True)
    result = {"language": info.language, "duration": info.duration, "segments": []}
    subtitles = []
    for segment in segments:
        text = segment.text.strip()
        if not text:
            continue
        words = [{"word": w.word.strip(), "start": w.start, "end": w.end}
                 for w in segment.words or [] if w.word.strip()]
        result["segments"].append({"start": segment.start, "end": segment.end,
                                   "text": text, "words": words})
        subtitles.append(f"{len(subtitles)+1}\n{timestamp(segment.start)} --> {timestamp(segment.end)}\n{text}\n")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    write_atomic(args.output.with_suffix(".srt"), "\n".join(subtitles))
    write_atomic(args.output, json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
