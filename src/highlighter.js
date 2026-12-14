import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getPaths } from './db.js';
import { mediaTools, resolveInput, runTool } from './mediaTools.js';

const pending = new Map();
const model = process.env.WHISPER_MODEL || 'base';

function transcriptPath(source) {
  const stat = fs.statSync(source, { bigint: true });
  const key = crypto.createHash('sha256').update([source, stat.size, stat.mtimeNs, model].join('\0')).digest('hex');
  return path.join(getPaths().dataDir, 'transcripts', key + '.json');
}

export function hasTranscript(filename) {
  return fs.existsSync(transcriptPath(resolveInput(filename)));
}

export function cachedTranscript(filename) {
  const file = transcriptPath(resolveInput(filename));
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

export function updateTranscriptWords(filename, edits) {
  const file = transcriptPath(resolveInput(filename));
  if (!fs.existsSync(file)) throw new Error('Analyze the transcript first.');
  if (!Array.isArray(edits) || edits.length > 10000) throw new Error('Invalid transcript edits.');
  const transcript = JSON.parse(fs.readFileSync(file, 'utf8'));
  const changed = new Set();
  for (const edit of edits) {
    if (!Number.isInteger(edit?.segment) || !Number.isInteger(edit.index)) throw new Error('Invalid word index.');
    const word = transcript.segments?.[edit.segment]?.words?.[edit.index];
    if (!word || typeof edit.text !== 'string' || !edit.text.trim() || edit.text.length > 200 || /[\r\n]/.test(edit.text)) {
      throw new Error('Invalid word edit.');
    }
    word.word = edit.text.trim();
    if (edit.start !== undefined || edit.end !== undefined) {
      if (![edit.start, edit.end].every(Number.isFinite) || edit.start < 0 ||
          edit.end <= edit.start || edit.end > transcript.duration + 0.02) {
        throw new Error('Use a positive word interval within the source video.');
      }
      if (edit.start !== word.start || edit.end !== word.end) changed.add(word);
      word.start = edit.start;
      word.end = edit.end;
    }
  }
  const words = transcript.segments.flatMap(segment => segment.words || []);
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (changed.has(word) && (word.start < words[i-1]?.end || word.end > words[i+1]?.start)) {
      throw new Error('Word times cannot overlap the previous or next word.');
    }
  }
  for (const index of new Set(edits.map(e => e.segment))) {
    const segment = transcript.segments[index];
    segment.text = segment.words.map(word => word.word.trim()).join(' ');
    segment.start = segment.words[0].start;
    segment.end = segment.words.at(-1).end;
  }
  const stamp = sec => new Date(Math.round(sec * 1000)).toISOString().slice(11, 23).replace('.', ',');
  const srt = transcript.segments.map((s, i) =>
    `${i+1}\n${stamp(s.start)} --> ${stamp(s.end)}\n${s.text}\n`).join('\n');
  const temp = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify(transcript, null, 2), 'utf8');
    fs.writeFileSync(temp + '.srt', srt);
    fs.renameSync(temp + '.srt', file.replace(/\.json$/, '.srt'));
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
    if (fs.existsSync(temp + '.srt')) fs.unlinkSync(temp + '.srt');
  }
  return transcript;
}

export async function transcribe(filename) {
  const source = resolveInput(filename);
  const file = transcriptPath(source);
  if (fs.existsSync(file)) return cachedTranscript(filename);
  if (!pending.has(file)) {
    const { python } = mediaTools();
    if (!python) throw new Error('Install faster-whisper in .venv and restart AccountWarm.');
    const script = path.join(getPaths().rootDir, 'scripts', 'transcribe.py');
    const job = runTool(python, [script, source, file, '--model', model, '--device', process.env.WHISPER_DEVICE || 'cpu'])
      .then(() => {
        if (file !== transcriptPath(source)) throw new Error('Source changed during transcription. Analyze again.');
        return JSON.parse(fs.readFileSync(file, 'utf8'));
      })
      .finally(() => pending.delete(file));
    pending.set(file, job);
  }
  return pending.get(file);
}

function excerpt(text, keyword = '') {
  const offset = Math.max(0, text.toLowerCase().indexOf(keyword) - 35);
  return (offset ? '...' : '') + text.slice(offset, offset + 140).trim() + (text.length > offset + 140 ? '...' : '');
}

function distinctRanges(candidates) {
  const results = [];
  for (const item of candidates.sort((a, b) => b.score - a.score || a.startSec - b.startSec)) {
    if (results.some(r => Math.min(r.endSec, item.endSec) - Math.max(r.startSec, item.startSec)
        > 0.35 * Math.min(r.endSec - r.startSec, item.endSec - item.startSec))) continue;
    results.push(item);
    if (results.length === 10) break;
  }
  return results;
}

export function suggestTranscript(transcript, query = '') {
  const keyword = String(query).trim().toLowerCase();
  const words = transcript.segments.flatMap(s => s.words?.length ? s.words : [{ ...s, word: s.text }])
    .filter(w => w.end > w.start && w.word?.trim());
  const candidates = [];
  const sentences = [];
  let start = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const complete = /[.!?。！？]["']?$/.test(w.word) || !words[i + 1] || words[i + 1].start - w.end >= 0.55;
    if (!complete && w.end - words[start].start < 25) continue;
    sentences.push({
      start: words[start].start, end: w.end, complete,
      text: words.slice(start, i + 1).map(x => x.word.trim()).join(' ').replace(/\s+/g, ' '),
    });
    start = i + 1;
  }
  for (let i = 0; i < sentences.length; i++) {
    const startSec = sentences[i].start;
    let text = '';
    for (let j = i; j < sentences.length; j++) {
      const { end: endSec, complete } = sentences[j];
      const length = endSec - startSec;
      if (length > 55 || (j > i && sentences[j].start - sentences[j - 1].end > 4)) break;
      text = (text + ' ' + sentences[j].text).trim();
      if (length < 20 || !text.toLowerCase().includes(keyword)) continue;
      const hook = /[?!]|\b(why|how|secret|mistake|never|because|instead|first)\b|\d+/i.test(text.slice(0, 100));
      const score = (complete ? 3 : 0) + (!i || sentences[i - 1].complete ? 2 : 0)
        + (hook ? 2 : 0) + Math.min(2, text.length / length / 7) - Math.abs(length - 36) / 18;
      candidates.push({ startSec, endSec, snippet: excerpt(text, keyword), score: Number(score.toFixed(2)) });
    }
  }
  return distinctRanges(candidates);
}

// Half-second RMS windows. Compare each peak with its local floor so quiet sections compete.
export function suggestPeaks(levels, duration = levels.length / 2) {
  if (duration < 20) return [];
  const candidates = [];
  for (let i = 0; i < levels.length; i++) {
    const peak = levels[i];
    if (peak < 0.005 || peak < levels[i - 1] || peak <= levels[i + 1]) continue;
    const local = levels.slice(Math.max(0, i - 20), i + 21).sort((a, b) => a - b);
    const floor = Math.max(0.002, local[Math.floor(local.length / 2)]);
    if (peak < floor * 1.25) continue;
    const at = i / 2 + 0.25;
    const startSec = Math.max(0, Math.min(at - 18, duration - 30));
    const score = 20 * Math.log10(peak / floor) + 10 * peak;
    candidates.push({ startSec, endSec: Math.min(duration, startSec + 30),
      snippet: `Audio peak at ${at.toFixed(2)}s`, score: Number(score.toFixed(2)) });
  }
  return distinctRanges(candidates);
}

async function scanAudio(source) {
  const levels = [];
  let sum = 0;
  let count = 0;
  let carry = Buffer.alloc(0);
  await runTool(mediaTools().ffmpeg, ['-v', 'error', '-i', source, '-map', '0:a:0', '-ac', '1',
    '-ar', '8000', '-f', 's16le', 'pipe:1'], {
    onData(chunk) {
      const data = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      let i = 0;
      for (; i + 1 < data.length; i += 2) {
        sum += (data.readInt16LE(i) / 32768) ** 2;
        if (++count === 4000) {
          levels.push(Math.sqrt(sum / count));
          sum = count = 0;
        }
      }
      carry = data.subarray(i);
    },
  });
  const duration = levels.length / 2 + count / 8000;
  if (count) levels.push(Math.sqrt(sum / count));
  return suggestPeaks(levels, duration);
}

export async function analyzeClips({ sourceFilename, highlightMode, keyword }) {
  const source = resolveInput(sourceFilename);
  if (highlightMode === 'audio_peaks') return scanAudio(source);
  if (highlightMode === 'transcript') return suggestTranscript(await transcribe(sourceFilename), keyword);
  throw new Error('Select transcript or audio peaks for analysis.');
}
