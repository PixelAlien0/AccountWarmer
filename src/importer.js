import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { probeMedia, listInputVideos } from './clipper.js';
import { hasTranscript } from './highlighter.js';
import { getPaths, getPortfolio, listSources, saveSource } from './db.js';
import { mediaTools, runTool, VIDEO_EXTS } from './mediaTools.js';

let job = { status: 'idle' };
export function importStatus() { return job; }
export function youtubeUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Enter a valid YouTube URL.'); }
  if (url.protocol !== 'https:' || !['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(url.hostname)) {
    throw new Error('Enter a valid YouTube URL.');
  }
  const id = url.hostname === 'youtu.be' ? url.pathname.slice(1) :
    url.pathname === '/watch' ? url.searchParams.get('v') :
    url.pathname.match(/^\/(?:shorts|live)\/([^/]+)$/)?.[1];
  if (!/^[\w-]{11}$/.test(id || '')) throw new Error('Enter a link to one YouTube video.');
  return 'https://www.youtube.com/watch?v=' + id;
}
function command() {
  const python = mediaTools().python;
  if (!python) throw new Error('Python is unavailable.');
  return python;
}
export async function inspectYoutube(url) {
  const output = await runTool(command(), ['-m', 'yt_dlp', '--ignore-config', '--js-runtimes', 'node', '--no-playlist',
    '--dump-single-json', '--skip-download', youtubeUrl(url)]);
  const data = JSON.parse(output);
  return { id: data.id, title: data.title, duration: data.duration,
    qualities: [...new Set((data.formats || []).map(f => f.height).filter(Boolean))].sort((a,b) => b-a) };
}

const probeCache = new Map();
export async function sourceLibrary() {
  const meta = new Map(listSources().map(item => [item.name, item]));
  const files = listInputVideos();
  for (const file of files) {
    const key = [file.name, file.modifiedAt, file.sizeBytes].join(':');
    const stored = meta.get(file.name);
    if (stored?.modifiedAt === file.modifiedAt && stored.sizeBytes === file.sizeBytes) {
      Object.assign(file, stored);
    } else {
      if (!probeCache.has(key)) {
        probeCache.set(key, probeMedia(path.join(getPaths().inputDir, file.name)).catch(() => null));
      }
      file.durationSec = (await probeCache.get(key))?.durationSec || 0;
    }
    file.hasTranscript = hasTranscript(file.name);
  }
  return files;
}

function destination(name, portfolioId) {
  if (portfolioId && !getPortfolio(portfolioId)) throw new Error('Unknown portfolio.');
  const { inputDir } = getPaths();
  const target = path.join(inputDir, name);
  if (fs.existsSync(target)) throw new Error('Already in your library. Open the existing video.');
  return { target, temp: fs.mkdtempSync(path.join(inputDir, '.import-')) };
}

async function publish(file, target, title, portfolioId, url = null) {
  const media = await probeMedia(file);
  if (!media.width || !media.durationSec) throw new Error('This file has no playable video.');
  const stat = fs.statSync(file);
  const entry = { name: path.basename(target), title, portfolioId: portfolioId || null, url,
    durationSec: media.durationSec, modifiedAt: stat.mtime.toISOString(), sizeBytes: stat.size };
  // Same-volume link is atomic and fails if another import won the name.
  fs.linkSync(file, target);
  try { saveSource(entry); }
  catch (error) {
    fs.unlinkSync(target);
    throw error;
  }
  return entry;
}

export async function importLocal(stream, name, portfolioId) {
  if (typeof name !== 'string' || /[\\/:*?"<>|\x00-\x1f]/.test(name) || name !== path.basename(name)
      || !VIDEO_EXTS.has(path.extname(name).toLowerCase()) || /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name)) {
    throw new Error('Choose a video file with a valid filename.');
  }
  const { temp, target } = destination(name, portfolioId);
  try {
    const file = path.join(temp, 'upload' + path.extname(name));
    await pipeline(stream, fs.createWriteStream(file, { flags: 'wx' }));
    return await publish(file, target, path.parse(name).name, portfolioId);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

export function startImport({ url, quality = 1080, portfolioId }) {
  if (job.status === 'downloading') throw new Error('An import is already running.');
  const safeUrl = youtubeUrl(url);
  const height = Number(quality);
  if (![360, 480, 720, 1080, 1440, 2160].includes(height)) throw new Error('Invalid quality.');
  const python = command();
  const { ffmpeg } = mediaTools();
  if (!ffmpeg) throw new Error('FFmpeg is unavailable.');
  const filename = 'youtube_' + new URL(safeUrl).searchParams.get('v') + '.mp4';
  const { target, temp } = destination(filename, portfolioId);
  const current = { status: 'downloading', progress: 'Connecting to YouTube...', filename };
  job = current;
  async function download() {
    try {
      const video = `bestvideo[height<=${height}][ext=mp4]`;
      const format = `${video}[vcodec^=avc1]+bestaudio[ext=m4a]/best[height<=${height}][ext=mp4]/${video}+bestaudio[ext=m4a]`;
      await runTool(python, ['-m', 'yt_dlp', '--ignore-config', '--js-runtimes', 'node', '--no-playlist',
        '--match-filter', '!is_live', '--newline', '--no-overwrites', '--write-info-json',
        '--merge-output-format', 'mp4', '--ffmpeg-location', ffmpeg, '-f', format,
        '-o', 'source.%(ext)s', safeUrl], {
        cwd: temp,
        onData(chunk) {
          const progress = chunk.toString().match(/[\d.]+%[^\r\n]*/g)?.at(-1);
          if (progress) current.progress = progress.trim().slice(0, 130);
        },
      });
      current.progress = 'Checking video...';
      const info = JSON.parse(fs.readFileSync(path.join(temp, 'source.info.json'), 'utf8'));
      let file = path.join(temp, 'source.mp4');
      if (!fs.existsSync(file)) throw new Error('YouTube returned no MP4 file.');
      if (info.vcodec && !info.vcodec.startsWith('avc')) {
        current.progress = 'Preparing MP4 for playback...';
        const converted = path.join(temp, 'playable.mp4');
        await runTool(ffmpeg, ['-v', 'error', '-i', file, '-c:v', 'libx264', '-preset', 'fast',
          '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', converted]);
        file = converted;
      }
      await publish(file, target, info.title || filename, portfolioId, safeUrl);
      current.status = 'complete';
    } finally {
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
    }
  }
  download().catch(err => { current.status = 'error'; current.error = err.message; });
  return current;
}
