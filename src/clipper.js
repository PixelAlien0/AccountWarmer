import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { ClipAssignmentError, createClip, getPaths, listClips, getPortfolio, getAccount, normalizeClipPreset } from './db.js';
import { generateAss } from './captions.js';
import { transcribe } from './highlighter.js';
import { mediaTools, resolveInput, runTool, VIDEO_EXTS } from './mediaTools.js';
export { getToolCapabilities } from './mediaTools.js';

const bus = new EventEmitter();

let activeBatch = null;

export function onClipperEvent(fn) {
  bus.on('event', fn);
  return () => bus.off('event', fn);
}

function emitEvent(type, payload = {}) {
  bus.emit('event', { type, ...payload, timestamp: new Date().toISOString() });
}

function emitLog(level, message) {
  emitEvent('clip_log', { level, message });
}

let lastError = null;

export function getClipperState() {
  return {
    lastError,
    processing: Boolean(activeBatch),
    currentFile: activeBatch?.sourceName || null,
    doneCount: activeBatch?.doneCount || 0,
    totalCount: activeBatch?.totalCount || 0,
  };
}

export function parseTimestamp(raw) {
  const str = String(raw ?? '').trim();
  if (!str) {
    throw new Error('Empty timestamp.');
  }
  if (/^\d+(\.\d+)?$/.test(str)) {
    return Number(str);
  }
  const parts = str.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) {
    throw new Error(`Invalid timestamp format: "${str}"`);
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
  return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
}

export function parseSegmentLines(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (!lines.length) {
    throw new Error('Enter at least one segment (e.g. 00:15 - 00:45 | Hook caption).');
  }

  return lines.map((line, idx) => {
    const [rangePart, ...captionParts] = line.split('|');
    const caption = captionParts.join('|').trim();
    const match = rangePart.trim().match(/^(.+?)\s*[-–to]+\s*(.+)$/i);
    if (!match) {
      throw new Error(`Line ${idx + 1}: expected "start - end", got "${line}".`);
    }
    const startSec = parseTimestamp(match[1]);
    const endSec = parseTimestamp(match[2]);
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) {
      throw new Error(`Line ${idx + 1}: end time must be after start time.`);
    }
    return { startSec, endSec, caption };
  });
}

function parseSrtTime(tc) {
  const match = String(tc || '').trim().match(/^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!match) return null;
  return (
    Number(match[1]) * 3600 +
    Number(match[2]) * 60 +
    Number(match[3]) +
    Number(match[4]) / 1000
  );
}

function formatSrtTime(sec) {
  const clamped = Math.max(0, sec);
  const totalMs = Math.round(clamped * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function sliceSrt(srtText, startSec, endSec) {
  const blocks = String(srtText || '').trim().split(/\r?\n\s*\r?\n/);
  const out = [];
  let index = 1;

  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trimEnd());
    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;

    const [rawStart, rawEnd] = lines[timeLineIdx].split('-->').map((s) => s.trim().split(/\s+/)[0]);
    const bStart = parseSrtTime(rawStart);
    const bEnd = parseSrtTime(rawEnd);
    if (bStart === null || bEnd === null) continue;
    if (bEnd <= startSec || bStart >= endSec) continue;

    const relStart = Math.max(0, bStart - startSec);
    const relEnd = Math.min(endSec - startSec, bEnd - startSec);
    if (relEnd <= relStart) continue;

    const textLines = lines.slice(timeLineIdx + 1).filter(Boolean);
    if (!textLines.length) continue;

    out.push(`${index}\n${formatSrtTime(relStart)} --> ${formatSrtTime(relEnd)}\n${textLines.join('\n')}`);
    index += 1;
  }

  return out.join('\n\n');
}

function sanitizeBaseName(name) {
  return path.parse(String(name || 'clip')).name.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48) || 'clip';
}

export function listInputVideos() {
  const { inputDir } = getPaths();
  if (!fs.existsSync(inputDir)) return [];

  const entries = fs.readdirSync(inputDir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && VIDEO_EXTS.has(path.extname(e.name).toLowerCase()))
    .map((e) => {
      const fullPath = path.join(inputDir, e.name);
      const stat = fs.statSync(fullPath);
      const srtPath = path.join(inputDir, `${path.parse(e.name).name}.srt`);
      return {
        name: e.name,
        sizeBytes: stat.size,
        hasSrt: fs.existsSync(srtPath),
        modifiedAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

export async function probeMedia(filePath) {
  const output = await runTool(mediaTools().ffprobe, [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath,
  ]);
  const parsed = JSON.parse(output);
  const video = parsed.streams?.find(s => s.codec_type === 'video');
  return {
    durationSec: Number(parsed.format?.duration) || 0,
    width: video?.width || 0,
    height: video?.height || 0,
    hasAudio: parsed.streams?.some(s => s.codec_type === 'audio'),
  };
}

// Use silenceremove's original packet times to locate gaps, then cut those
// intervals from both streams. Burn captions on the original timeline first.
async function silenceFilters(inputArgs) {
  const gaps = [];
  let previousEnd = 0;
  let pending = '';
  const scan = 'aresample=16000,asetnsamples=n=320:p=0,' +
    'silenceremove=stop_periods=-1:stop_duration=0.4:stop_threshold=-40dB:stop_silence=0.1:timestamp=copy,ashowinfo';
  await runTool(mediaTools().ffmpeg, ['-nostats', ...inputArgs, '-vn', '-af', scan, '-f', 'null', '-'], {
    onLog(chunk) {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop();
      for (const line of lines) {
        const packet = line.match(/ashowinfo.*pts_time:([\d.]+).*nb_samples:(\d+)/);
        if (!packet) continue;
        const start = Number(packet[1]);
        if (start - previousEnd > 0.1) gaps.push([previousEnd, start]);
        previousEnd = start + Number(packet[2]) / 16000;
      }
    },
  });
  if (!gaps.length) return {};
  const drop = gaps.map(([a, b]) => `gte(t,${a.toFixed(3)})*lt(t,${b.toFixed(3)})`).join('+');
  const shift = gaps.map(([a, b]) => `gte(T,${b.toFixed(3)})*${(b-a).toFixed(3)}`).join('+');
  return {
    video: `select='not(${drop})',setpts='PTS-(${shift})/TB'`,
    audio: `asetnsamples=n=480:p=0,aselect='not(${drop})',asetpts=N/SR/TB`,
  };
}

function buildFilterGraph({ framing, subtitle, blurFilter, cuts }) {
  let suffix = '';
  if (subtitle === 'clip.ass') suffix = ',subtitles=clip.ass';
  if (subtitle === 'clip.srt') {
    suffix = ",subtitles=clip.srt:force_style='FontName=Arial,FontSize=17,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Alignment=2,MarginV=48'";
  }
  if (cuts.video) suffix += ',' + cuts.video;

  if (framing === 'crop') {
    return {
      isComplex: false,
      filter: `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1${suffix}`,
    };
  }

  if (framing === 'original') {
    return {
      isComplex: false,
      filter: suffix ? suffix.slice(1) : null,
    };
  }

  // Blur background fill: keeps full 16:9 frame centered over blurred 9:16 canvas
  return {
    isComplex: true,
    filter: `[0:v]split=2[bg][fg];[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,${blurFilter}[bgb];[fg]scale=1080:1920:force_original_aspect_ratio=decrease[fgf];[bgb][fgf]overlay=(W-w)/2:(H-h)/2,setsar=1${suffix}[vout]`,
  };
}

async function fileSha256(filePath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

export async function startClipBatch(options) {
  if (activeBatch) throw new Error('A clip rendering batch is already running.');
  const { sourceFilename, accountId, portfolioId, segmentsText, normalizeAudio = true, tightenSilence } = options;
  const sourcePath = resolveInput(sourceFilename);
  const segments = parseSegmentLines(segmentsText);
  const portfolio = portfolioId ? getPortfolio(portfolioId) : null;
  if (portfolioId && !portfolio) throw new Error('Target portfolio not found.');
  const account = accountId ? getAccount(accountId) : null;
  if (accountId && (!account || account.status === 'disabled' || (portfolio && account.portfolioId !== portfolioId))) {
    throw new Error('Choose an available account in this portfolio.');
  }
  const defaults = portfolio?.clipPreset ?? normalizeClipPreset();
  const { framing = defaults.framing, defaultHashtags = defaults.defaultHashtags,
    captionPreset = portfolio ? defaults.captionPreset : 'srt' } = options;
  const features = mediaTools();
  if (!['blur', 'crop', 'original'].includes(framing)) throw new Error('Invalid framing mode.');
  if (!features.encoder) throw new Error('No supported video encoder found in ffmpeg.');
  if (tightenSilence && !features.silenceremove) throw new Error('FFmpeg lacks silenceremove.');
  if (!['srt', 'none', 'streamer_pop', 'editorial_clean', 'minimal'].includes(captionPreset)) {
    throw new Error('Invalid caption preset.');
  }
  const useWords = !['none', 'srt'].includes(captionPreset);
  let srt = '';
  if (captionPreset === 'srt') {
    const auto = path.join(getPaths().inputDir, path.parse(sourceFilename).name + '.srt');
    srt = String(options.srtText || '').trim() || (fs.existsSync(auto) ? fs.readFileSync(auto, 'utf8') : '');
  }
  if ((useWords || srt) && !features.subtitles) throw new Error('Caption rendering requires FFmpeg with libass.');
  activeBatch = { sourceName: sourceFilename, doneCount: 0, totalCount: segments.length };
  lastError = null;
  let media;
  try {
    media = await probeMedia(sourcePath);
    if (!media.width || segments.some(s => s.startSec >= media.durationSec || s.endSec > media.durationSec + 0.1)) {
      throw new Error('Check that all ranges are inside the video duration.');
    }
    if (useWords && !media.hasAudio) throw new Error('Word captions require an audio track.');
  } catch (err) {
    activeBatch = null;
    throw err;
  }
  emitLog('info', `Rendering ${segments.length} clip(s) from "${sourceFilename}"`);
  emitEvent('clip_progress', getClipperState());

  async function runBatch() {
    const { clipsDir } = getPaths();
    const stamp = crypto.randomUUID().slice(0, 12);
    const workDir = fs.mkdtempSync(path.join(clipsDir, '.render-'));
    try {
      const transcript = useWords ? await transcribe(sourceFilename) : null;
      for (const [index, seg] of segments.entries()) {
        const outName = `${sanitizeBaseName(sourceFilename)}_${stamp}_${String(index + 1).padStart(2, '0')}.mp4`;
        const temp = path.join(workDir, outName);
        const outPath = path.join(clipsDir, outName);
        const duration = seg.endSec - seg.startSec;
        const aspect = framing === 'original' ? media.width / media.height : undefined;
        const text = transcript ? generateAss(transcript, seg.startSec, seg.endSec, captionPreset, aspect)
          : sliceSrt(srt, seg.startSec, seg.endSec);
        const subtitle = text ? (transcript ? 'clip.ass' : 'clip.srt') : null;
        if (subtitle) fs.writeFileSync(path.join(workDir, subtitle), text);
        else if (useWords || srt) emitLog('warn', `No captions in range ${index + 1}. Rendering without text.`);
        const input = ['-ss', String(seg.startSec), '-t', String(duration), '-i', sourcePath];
        const cuts = media.hasAudio && tightenSilence ? await silenceFilters(input) : {};
        const { isComplex, filter } = buildFilterGraph({ framing, subtitle, blurFilter: features.blurFilter, cuts });
        const args = ['-v', 'error', ...input];
        if (isComplex) args.push('-filter_complex', filter, '-map', '[vout]');
        else {
          args.push('-map', '0:v:0');
          if (filter) args.push('-vf', filter);
        }
        if (media.hasAudio) {
          args.push('-map', '0:a:0');
          const audio = [cuts.audio, normalizeAudio && features.loudnorm && 'loudnorm=I=-14:TP=-1.5:LRA=11'].filter(Boolean);
          if (audio.length) args.push('-af', audio.join(','));
        }
        args.push('-c:v', features.encoder);
        if (features.encoder === 'libx264') args.push('-preset', 'fast', '-crf', '21');
        else if (features.encoder === 'h264_mf') args.push('-b:v', '4M');
        else args.push('-q:v', '4');
        args.push('-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-map_metadata', '-1',
          '-movflags', '+faststart', temp);
        await runTool(features.ffmpeg, args, { cwd: workDir });
        const sha256 = await fileSha256(temp);
        const actual = await probeMedia(temp);
        const record = {
          filename: outName, sourceName: sourceFilename, startSec: seg.startSec, endSec: seg.endSec,
          durationSec: actual.durationSec, framing, hasCaptions: Boolean(subtitle),
          portfolioId: portfolioId || account?.portfolioId, accountId, sha256, sizeBytes: fs.statSync(temp).size,
          caption: [seg.caption, String(defaultHashtags).trim()].filter(Boolean).join(' '),
        };
        fs.renameSync(temp, outPath);
        let clip;
        try {
          clip = createClip(record);
        } catch (err) {
          if (!(err instanceof ClipAssignmentError)) throw err;
          clip = createClip({ ...record, accountId: null });
          emitLog('warn', `${err.message} Left ${outName} unassigned.`);
        }
        activeBatch.doneCount++;
        emitLog('info', `Rendered ${index + 1}/${segments.length}: ${outName}`);
        emitEvent('clip_created', { clip, state: getClipperState() });
      }
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }

  runBatch().catch(err => {
    lastError = err.message;
    emitLog('error', `Clip render error: ${lastError}`);
  }).finally(() => {
    activeBatch = null;
    emitEvent('clip_progress', getClipperState());
  });
  return { totalSegments: segments.length };
}

export async function syncClipsFolder() {
  const { clipsDir } = getPaths();
  if (!fs.existsSync(clipsDir)) return [];

  const existingFiles = new Set(listClips().map((c) => c.filename));
  const entries = fs.readdirSync(clipsDir, { withFileTypes: true });
  const added = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!VIDEO_EXTS.has(path.extname(entry.name).toLowerCase())) continue;
    if (existingFiles.has(entry.name)) continue;

    const fullPath = path.join(clipsDir, entry.name);
    const stat = fs.statSync(fullPath);
    let durationSec = 0;
    try {
      const info = await probeMedia(fullPath);
      durationSec = Math.round(info.durationSec);
    } catch {
      // Non-fatal if ffprobe cannot inspect an external file
    }

    const sha256 = await fileSha256(fullPath);
    // Another scan may have imported this file while we were probing or hashing.
    if (listClips().some(c => c.filename === entry.name)) continue;
    const clip = createClip({
      filename: entry.name,
      sourceName: 'manual_import',
      durationSec,
      framing: 'original',
      hasCaptions: false,
      status: 'queued',
      sha256,
      sizeBytes: stat.size,
    });
    added.push(clip);
  }

  if (added.length) {
    emitLog('info', `Imported ${added.length} clip(s) from clips/ folder`);
  }
  return added;
}

export function getUploaderUrl(account) {
  return account?.platform === 'instagram'
    ? 'https://www.instagram.com'
    : 'https://www.tiktok.com/creator-center/upload';
}
