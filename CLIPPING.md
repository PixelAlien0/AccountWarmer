# Local clipping on Windows

Run `npm start` from the project folder and open [AccountWarm](http://127.0.0.1:3847).

1. Under **Accounts**, use the pencil next to a portfolio to save its highlights, framing, caption style and hashtags. Existing portfolios start in manual mode with blur fill and captions off. Defaults are applied on read and saved on the next store write.
2. In **Source Library**, select a target portfolio. Paste a single YouTube video link, use **Check video** to see the title, duration and available resolutions, then choose a maximum resolution and click **Import**. Use footage you have permission to download and reuse. A repeated link opens no new copy. Select the existing video in **Source library**.
3. For a video on disk, drop the file into **Source Library**, choose **Import local video**, or place it in `input/` and click **Refresh** in the editor. Search the library by title, filename or portfolio. Opening an imported video applies its saved portfolio. You can change the target before rendering.
4. In **AI Clipper**, choose **Transcript** for speech or **Audio peaks** for energy changes and click **Analyze**. Enter a keyword and analyze again to search cached speech. Click a suggestion to add its range and post text to **Segments**. For a manual cut, use **Set start** and **Set end** or enter a line such as `00:10 - 00:42 | A useful tip`.
5. In **Video Editor**, use the IN and OUT sliders or the seconds fields and **Play range** to review the cut. **Update range** changes the most recently selected or added range while preserving its post text. **Add range** adds another line. You can also edit any line directly. **Render Clips** processes all listed ranges.
6. **None** turns off burned captions. **Streamer pop** highlights spoken words. **Editorial clean** and **Minimal** show phrases. For these three styles, open the transcript, select a word, and correct its spelling or its start and end in seconds. Keep times within the video and avoid overlapping adjacent words. **Save transcript edits** updates local JSON and SRT for future clips from this source. Rendering with a speech style also saves pending corrections. Save edits before reloading the page.
7. **Matching or pasted SRT** uses pasted text or a same-name SRT in `input/`. SRT and optional silence cuts apply during export. The browser preview uses source timing and approximates the final font rendering and blur.
8. Leave the account blank for automatic routing. In **Clips Queue**, choose a target portfolio. **Auto-Assign (Round-Robin)** distributes unassigned queued clips for the selected portfolio and any with no portfolio, across both platforms. It uses ready accounts if available, otherwise new or warming accounts. It considers existing queue loads. The status filter only changes the view.
9. Open **Post editor** on a rendered clip. Edit the title, caption and hashtags. Optionally record a planned local time for **Calendar** and enter USD earnings for **Revenue**. Pause on a frame and select **Use current frame**. Add an optional headline. **Save post** stores the text, frame time and headline locally. **Download JPG** exports the cover at the clip's resolution. Use **Copy post** and **Download clip** to prepare the upload.
10. Open the uploader and mark the clip posted yourself. Requeuing archives the published entry and its earnings, then clears the assignment, schedule and earnings on the new draft. Archived posts are read-only. Older history may only include an account and file hash. Duplicate checks compare file hashes per account, including old 12-character hashes. A different encode can have a different hash.

## Local tools

This workspace uses Python 3.12 in `.venv`, faster-whisper on CPU with int8, a cached multilingual `base` model in `data/models/`, project FFmpeg in `bin/ffmpeg/` and ffprobe on PATH. YouTube imports use yt-dlp with the project Python environment and the Node runtime. The server probes tools once at startup. Transcripts are JSON and SRT pairs in `data/transcripts/`, keyed by source path, size, modification time and model. An uncached model needs an initial download. Footage stays local.

To set up another Windows checkout with `uv`, Node and ffprobe installed, run these commands in PowerShell from the project root.

```powershell
npm.cmd ci
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe -r scripts\requirements.txt
New-Item -ItemType Directory -Force bin\ffmpeg | Out-Null
Copy-Item .venv\Lib\site-packages\imageio_ffmpeg\binaries\*.exe bin\ffmpeg\ffmpeg.exe
npm.cmd run install-browser
npm.cmd start
```

The server accepts `WHISPER_MODEL` and `WHISPER_DEVICE` environment variables. Set `WHISPER_DEVICE` to `cuda` only on a machine configured for CTranslate2 CUDA inference. For standalone transcription run `.venv\Scripts\python.exe scripts\transcribe.py input\video.mp4 data\transcripts\example.json`.

## Verification

`npm test` runs isolated unit tests and the visual rules audit. `npm run test:e2e` uses Windows speech synthesis and headless Chromium on port 3899. It backs up the store, runs against a separate data directory, restores the test copy and verifies the live file is byte-identical. It does not open social accounts.
