import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getPaths } from './db.js';

const { rootDir } = getPaths();
const windows = process.platform === 'win32';
export const VIDEO_EXTS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.m4v']);

export function resolveInput(filename) {
  const name = String(filename || '');
  const file = path.join(getPaths().inputDir, name);
  if (!VIDEO_EXTS.has(path.extname(name).toLowerCase()) || name !== path.basename(name)
      || /[\\/:]/.test(name) || !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
    throw new Error('Select a valid source video from the input/ folder.');
  }
  return file;
}

function candidates(cmd) {
  const exe = windows ? cmd + '.exe' : cmd;
  const dirs = ['bin/ffmpeg', 'bin/ffmpeg/bin', 'bin'].map(dir => path.join(rootDir, dir));
  dirs.push(...(process.env.PATH || '').split(path.delimiter).filter(Boolean));
  return [...new Set(dirs.map(dir => path.join(dir.replace(/^"|"$/g, ''), exe)))]
    .filter(file => fs.existsSync(file));
}

function probe(file, ...args) {
  const result = spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  return result.status === 0 ? result.stdout : null;
}

function probeFfmpegFeatures() {
  let best = { score: -1, encoder: null, subtitles: false };
  for (const file of candidates('ffmpeg')) {
    const encoders = probe(file, '-hide_banner', '-encoders');
    const filters = probe(file, '-hide_banner', '-filters');
    if (!encoders || !filters) continue;
    const encoder = ['libx264', 'h264_mf', 'mpeg4'].find(name => encoders.includes(' ' + name + ' '));
    const subtitles = /\bsubtitles\s+V->V/.test(filters);
    const score = (encoder ? 4 : 0) + (subtitles ? 2 : 0) + (encoder === 'libx264' ? 1 : 0);
    if (score <= best.score) continue;
    best = {
      score, ffmpeg: file, encoder, subtitles,
      blurFilter: /\bboxblur\b/.test(filters) ? 'boxblur=20:5' : 'gblur=sigma=22',
      loudnorm: /\bloudnorm\b/.test(filters),
      silenceremove: /\bsilenceremove\b/.test(filters),
    };
    if (score === 7) break;
  }
  return best;
}

let cached;
export function mediaTools() {
  if (!cached) {
    const python = path.join(rootDir, '.venv', windows ? 'Scripts/python.exe' : 'bin/python');
    const interpreters = [python, ...candidates(windows ? 'python' : 'python3')];
    cached = {
      ...probeFfmpegFeatures(),
      ffprobe: candidates('ffprobe').find(file => probe(file, '-version')),
      python: interpreters.find(file => fs.existsSync(file) && !/\\WindowsApps\\/i.test(file)
        && probe(file, '-c', 'from faster_whisper import WhisperModel') !== null),
    };
  }
  return cached;
}

export function getToolCapabilities() {
  const tools = mediaTools();
  return {
    ffmpeg: Boolean(tools.ffmpeg), ffprobe: Boolean(tools.ffprobe), whisper: Boolean(tools.python),
    subtitles: tools.subtitles, encoder: tools.encoder, silenceremove: Boolean(tools.silenceremove),
  };
}

// Stream large PCM scans and keep only a bounded diagnostic tail.
export function runTool(file, args, { cwd, onData, onLog } = {}) {
  return new Promise((resolve, reject) => {
    if (!file) throw new Error('Required media tool missing. Check the Clips Queue tool status.');
    const proc = spawn(file, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let stdout = '';
    proc.stdout.on('data', chunk => {
      if (onData) onData(chunk);
      else stdout += chunk.toString();
    });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', text => {
      stderr = (stderr + text).slice(-2200);
      onLog?.(text);
    });
    proc.on('error', reject);
    proc.on('close', code => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr.trim() || `${path.basename(file)} exited with code ${code}`));
    });
  });
}
