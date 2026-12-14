import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mediaTools } from '../src/mediaTools.js';
import { probeMedia } from '../src/clipper.js';

const port = 3899;
const base = `http://127.0.0.1:${port}`;
fs.mkdirSync('data', { recursive: true });
const root = fs.mkdtempSync(path.resolve('data', 'clips-test-'));
const original = path.resolve('data/store.json');
const backup = path.join(root, 'store.backup');
const isolated = path.join(root, 'data/store.json');
const input = path.join(root, 'input');
const filename = "Speaker's test.mp4";
const errors = [];
let server;
let browser;

async function request(route, body, method = 'POST') {
  const response = await fetch(base + '/api/' + route, body ? {
    method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
  } : {});
  const data = await response.json();
  assert.ok(response.ok, data.error);
  return data;
}

async function until(fn, timeout = 90000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await fn();
    if (result) return result;
    await wait(200);
  } while (Date.now() < deadline);
  throw new Error('Timed out: ' + fn);
}

try {
  // The server can only write the isolated store. Never roll back concurrent user edits.
  fs.mkdirSync(input);
  fs.mkdirSync(path.dirname(isolated));
  if (fs.existsSync(original)) {
    fs.copyFileSync(original, backup);
    fs.copyFileSync(backup, isolated);
  }
  fs.writeFileSync(isolated, '{}');
  const { ffmpeg, ffprobe } = mediaTools();
  const wav = path.join(root, 'speech.wav');
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Speech
    $voice=New-Object System.Speech.Synthesis.SpeechSynthesizer
    $voice.SetOutputToWaveFile($env:TEST_WAV)
    $voice.Speak('How do you save time each morning? Here is a simple idea. Write a short list before breakfast.')
    $voice.Dispose()
  `], { windowsHide: true, env: { ...process.env, TEST_WAV: wav } });
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=640x360:r=12:d=45',
    '-i', wav, '-af', 'aresample=16000,apad=whole_dur=9,aloop=loop=6:size=144000', '-t', '45',
    '-c:v', 'libx264', '-c:a', 'aac', path.join(input, filename)], { windowsHide: true });

  server = spawn(process.execPath, ['server.js'], {
    windowsHide: true, env: { ...process.env, PORT: String(port), ACCOUNTWARM_STORAGE: root },
  });
  server.stderr.on('data', d => process.stderr.write(d));
  await Promise.race([
    once(server.stdout, 'data').then(([data]) => assert.match(data.toString(), /running at .*3899/)),
    once(server, 'exit').then(() => { throw new Error('Test server exited early.'); }),
  ]);
  const { capabilities } = await request('clips/status');
  console.log('Tool check', capabilities);
  assert.ok(capabilities.subtitles && capabilities.whisper && capabilities.encoder === 'libx264');
  const { portfolio } = await request('portfolios', { name: 'Education' });
  for (const platform of ['tiktok', 'instagram']) {
    await request('accounts', { username: platform, platform, status: 'ready', portfolioId: portfolio.id });
  }
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1490, height: 1000 } });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.setDefaultTimeout(12000);
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  const go = tab => page.click('[data-tab="' + tab + '"]');
  await page.waitForFunction(() => document.querySelector('[data-metric="ready"]')?.textContent === '2');
  assert.equal(await page.locator('.metric').count(), 8);
  await page.keyboard.press('Control+k');
  await page.fill('#quickQuery', 'settings');
  await page.keyboard.press('Enter');
  await page.selectOption('#theme', 'dark');
  await page.selectOption('#density', 'compact');
  await page.click('#toggleSidebar');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#tab-settings.active');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
  assert.equal(await page.getAttribute('html', 'data-density'), 'compact');
  assert.equal(await page.getAttribute('#toggleSidebar', 'aria-expanded'), 'false');
  await page.click('#toggleSidebar');
  await page.selectOption('#theme', 'light');
  await page.selectOption('#density', 'comfortable');
  await go('accounts');
  await page.locator('#accountsTableBody tr').first().click({ button: 'right' });
  await page.waitForSelector('#rowActions:visible');
  await page.keyboard.press('Escape');
  await page.click('[data-edit-portfolio="' + portfolio.id + '"]');
  await page.selectOption('#portHighlightMode', 'transcript');
  await page.selectOption('#portCaptionPreset', 'streamer_pop');
  await page.selectOption('#portFraming', 'crop');
  await page.fill('#portHashtags', '#education');
  await page.click('#btnSavePortfolio');
  await page.waitForSelector('#portfolioModal', { state: 'hidden' });
  await go('library');
  await page.selectOption('#clipTargetPortfolio', portfolio.id);
  const drop = await page.evaluateHandle(data => {
    const transfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    transfer.items.add(new File([bytes], 'Library test.mp4', { type: 'video/mp4' }));
    return transfer;
  }, fs.readFileSync(path.join(input, filename), 'base64'));
  await page.dispatchEvent('#sourceLibrary', 'drop', { dataTransfer: drop });
  await drop.dispose();
  await page.waitForFunction(() => document.querySelector('#clipSourceFile').value === 'Library test.mp4');
  await page.click('#sourceLibrary summary');
  await page.fill('#sourceSearch', 'Education');
  assert.equal(await page.locator('[data-source]').count(), 1);
  await page.click('[data-source="Library test.mp4"]');
  await page.waitForFunction(() => document.querySelector('#sourcePreview').readyState >= 2);
  await page.locator('#panelResize').press('ArrowRight');
  assert.equal(await page.getAttribute('#panelResize', 'aria-valuenow'), '420');
  await page.locator('#sourcePreview').evaluate(video => {
    video.pause();
    video.currentTime = 0;
    video.focus();
  });
  await page.waitForFunction(() => !document.querySelector('#sourcePreview').seeking);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('i');
  assert.equal(Number(await page.inputValue('#reviewStart')), 1);
  await page.fill('#reviewStart', '1');
  await page.fill('#reviewEnd', '3');
  await page.click('#addRange');
  await page.fill('#reviewEnd', '4');
  await page.click('#updateRange');
  assert.equal(await page.inputValue('#clipSegments'), '1 - 4');
  await page.click('#undoCut');
  assert.equal(await page.inputValue('#clipSegments'), '1 - 3');
  await page.click('#redoCut');
  assert.equal(await page.inputValue('#clipSegments'), '1 - 4');
  await go('clipper');
  await page.selectOption('#clipSourceFile', filename);
  assert.equal(await page.inputValue('#clipSegments'), '');
  assert.equal(await page.inputValue('#clipFraming'), 'crop');
  assert.equal(await page.inputValue('#clipCaptionPreset'), 'streamer_pop');
  assert.equal(await page.inputValue('#clipHashtags'), '#education');
  await page.click('#btnAnalyze');
  await page.waitForFunction(() => !document.querySelector('#btnAnalyze').disabled, null, { timeout: 120000 });
  console.log(await page.textContent('#analysisMessage'));
  const transcript = (await request('clips/transcript?' + new URLSearchParams({ sourceFilename: filename }))).transcript;
  const words = transcript.segments.flatMap(s => s.words);
  assert.ok(words.length > 20);
  const cache = path.join(root, 'data/transcripts');
  const files = fs.readdirSync(cache);
  assert.equal(files.length, 2);
  assert.match(fs.readFileSync(path.join(cache, files.find(f => f.endsWith('.srt'))), 'utf8'), /-->/);
  const json = path.join(cache, files.find(f => f.endsWith('.json')));
  const cachedTime = fs.statSync(json).mtimeMs;
  const suggestion = page.locator('[data-suggestion]').first();
  console.log('Speech words', words.length, 'suggestion', await suggestion.innerText());
  await suggestion.click();
  assert.match(await page.inputValue('#clipSegments'), /^\d+:\d+.* - .* \| .+/);
  const keyword = words[5].word.replace(/\W/g, '');
  await page.fill('#clipKeyword', keyword);
  await page.press('#clipKeyword', 'Enter');
  await page.waitForFunction(() => !document.querySelector('#btnAnalyze').disabled);
  await page.waitForSelector('#clipTranscript[open] #transcriptLines p');
  assert.ok((await page.locator('#transcriptLines input').evaluateAll(inputs => inputs.map(i => i.value).join(' '))).toLowerCase().includes(keyword.toLowerCase()));
  assert.ok(await suggestion.isVisible());
  const editable = page.locator('#transcriptLines input').first();
  const segmentIndex = Number(await editable.getAttribute('data-segment'));
  const wordIndex = Number(await editable.getAttribute('data-word'));
  await editable.fill('Corrected');
  const newStart = Number(await page.inputValue('#wordStart')) + 0.01;
  await page.fill('#wordStart', String(newStart));
  const saved = page.waitForResponse(r => r.url().endsWith('/clips/transcript') && r.request().method() === 'PATCH');
  await page.click('#saveTranscript');
  assert.equal((await saved).status(), 200);
  const changed = (await request('clips/transcript?' + new URLSearchParams({ sourceFilename: filename }))).transcript;
  assert.equal(changed.segments[segmentIndex].words[wordIndex].word, 'Corrected');
  assert.equal(changed.segments[segmentIndex].words[wordIndex].start, newStart);
  assert.match(fs.readFileSync(json.replace(/\.json$/, '.srt'), 'utf8'), /Corrected/);
  const editedTime = fs.statSync(json).mtimeMs;
  const invalid = await fetch(base + '/api/clips/transcript', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sourceFilename: filename, edits: [
      { segment: segmentIndex, index: wordIndex, text: 'Overlap', start: 0, end: 40 },
    ] }),
  });
  assert.equal(invalid.status, 400);
  assert.equal(fs.statSync(json).mtimeMs, editedTime);
  await page.locator('#sourcePreview').evaluate((v, t) => { v.currentTime = t; }, (words[7].start + words[7].end) / 2);
  await page.fill('#reviewStart', '0');
  await page.waitForSelector('#captionPreview .active-word');
  await page.selectOption('#clipFraming', 'blur');
  assert.equal(await page.locator('.vertical-review').getAttribute('data-framing'), 'blur');
  await page.selectOption('#clipFraming', 'crop');
  assert.equal(await page.locator('.vertical-review').getAttribute('data-framing'), 'crop');
  await page.selectOption('#clipCaptionPreset', 'none');
  assert.equal(await page.textContent('#captionPreview'), '');
  await page.selectOption('#clipCaptionPreset', 'streamer_pop');
  await page.selectOption('#clipHighlightMode', 'audio_peaks');
  await page.click('#btnAnalyze');
  await page.waitForSelector('[data-suggestion]');
  assert.match(await suggestion.innerText(), /Audio peak/);
  await page.fill('#clipSegments', '0 - 12 | Morning\n9 - 12 | Second');
  await page.check('#clipTightenSilence');
  await page.click('#btnRenderClips');
  const clips = await until(async () => {
    const data = await request('clips/status');
    if (data.clipper.lastError) throw new Error(data.clipper.lastError);
    return !data.clipper.processing && data.clips.length === 2 && data.clips;
  });
  assert.ok(editedTime >= cachedTime);
  assert.equal(fs.statSync(json).mtimeMs, editedTime);
  const first = clips.find(c => c.startSec === 0);
  assert.equal(first.caption, 'Morning #education');
  assert.equal(first.sha256.length, 64);
  assert.ok(first.hasCaptions);
  const file = path.join(root, 'clips', first.filename);
  const output = await probeMedia(file);
  console.log('Burned output', output);
  assert.equal(output.width, 1080);
  assert.equal(output.height, 1920);
  assert.ok(output.durationSec < 11.8 && output.durationSec > 6);
  const streams = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', file])).streams;
  assert.ok(Math.abs(streams[0].duration - streams[1].duration) < 0.2);
  // A black source cannot produce these lit pixels without burned text.
  const frame = execFileSync(ffmpeg, ['-v', 'error', '-ss', String((words[1].start + words[1].end) / 2),
    '-i', file, '-vf', 'crop=1080:360:0:1360', '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
    { maxBuffer: 2000000, windowsHide: true });
  let yellow = 0;
  for (let i = 0; i < frame.length; i += 3) {
    if (frame[i] > 190 && frame[i + 1] > 130 && frame[i + 2] < 115) yellow++;
  }
  assert.ok(yellow > 100, 'Missing highlighted word');
  await go('clips');
  assert.ok(await page.isVisible('.routing-row #clipTargetPortfolio'));
  await page.click('#btnAutoAssign');
  await page.waitForFunction(() => {
    const selects = [...document.querySelectorAll('[data-clip-assign]')];
    return selects.length === 2 && selects.every(s => s.value) && selects[0].value !== selects[1].value;
  });
  const assignments = (await request('clips/status')).clips;
  assert.equal(new Set(assignments.map(c => c.accountId)).size, 2);
  const editor = page.locator('[data-preview-clip="' + first.id + '"]');
  await editor.click();
  await page.waitForFunction(() => document.querySelector('#clipPreviewVideo').readyState >= 2);
  assert.equal(await page.inputValue('#postHashtags'), '#education');
  await page.fill('#postTitle', 'Morning tips');
  await page.fill('#postPlan', '2031-05-11T15:45');
  await page.fill('#postRevenue', '12.34');
  await page.fill('#clipPreviewCaption', 'A fresh start');
  await page.fill('#postHashtags', '#daily');
  await page.fill('#coverHeadline', 'Before breakfast');
  await page.locator('#clipPreviewVideo').evaluate(v => { v.currentTime = 1; });
  await page.waitForFunction(() => !document.querySelector('#clipPreviewVideo').seeking);
  await page.click('#chooseCover');
  const postSaved = page.waitForResponse(r => r.url().endsWith(first.id) && r.request().method() === 'PATCH');
  await page.click('#savePost');
  const post = (await (await postSaved).json()).clip;
  assert.equal(post.postTitle, 'Morning tips');
  assert.equal(post.revenueCents, 1234);
  assert.equal(post.plannedAt, new Date('2031-05-11T15:45').toISOString());
  assert.equal(post.caption, 'A fresh start #daily');
  assert.deepEqual(post.cover, { time: 1, headline: 'Before breakfast' });
  await page.click('#btnCloseClipPreview');
  await editor.click();
  await page.waitForSelector('#coverImage:visible');
  assert.equal(await page.inputValue('#coverHeadline'), 'Before breakfast');
  if (process.env.CLIPS_SCREENSHOT) {
    await page.screenshot({ path: process.env.CLIPS_SCREENSHOT.replace(/\.png$/, '-post.png') });
  }
  const download = page.waitForEvent('download');
  await page.click('#downloadCover');
  const jpg = path.join(root, 'cover.jpg');
  await (await download).saveAs(jpg);
  const cover = await probeMedia(jpg);
  assert.equal(cover.width, 1080);
  assert.equal(cover.height, 1920);
  await page.click('#btnCloseClipPreview');
  await go('calendar');
  await page.waitForSelector('[data-post="' + first.id + '"]');
  await page.fill('#calendarDay', '2030-05-11');
  assert.equal(await page.locator('#tab-overview [data-post]').count(), 0);
  await page.click('[data-all-days]');
  await page.waitForSelector('#tab-overview [data-post]');
  await go('revenue');
  assert.match(await page.innerText('#tab-overview'), /12\.34/);
  await go('clips');
  for (const width of [1150, 1366, 1490]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.ok(await page.locator('.clips-queue-col .table-scroll').evaluate(el => el.scrollWidth <= el.clientWidth),
      `Queue overflow at ${width}px`);
  }
  if (process.env.CLIPS_SCREENSHOT) {
    await page.locator('.content-area').evaluate(el => { el.scrollTop = 0; });
    await page.screenshot({ path: process.env.CLIPS_SCREENSHOT });
  }
  await request('clips/process', { sourceFilename: filename, segmentsText: '0 - 2 | SRT',
    srtText: '1\n00:00:00,000 --> 00:00:02,000\nTest', framing: 'blur' });
  const srtClip = await until(async () => {
    const data = await request('clips/status');
    if (data.clipper.lastError) throw new Error(data.clipper.lastError);
    return !data.clipper.processing && data.clips.find(c => c.caption === 'SRT');
  });
  assert.ok(srtClip.hasCaptions);
  assert.equal((await probeMedia(path.join(root, 'clips', srtClip.filename))).height, 1920);
  await request('clips/process', { sourceFilename: 'Library test.mp4', segmentsText: '1 - 3 | Clean',
    captionPreset: 'none', srtText: '1\n00:00:01,000 --> 00:00:02,000\nTest', framing: 'original' });
  const clean = await until(async () => {
    const data = await request('clips/status');
    if (data.clipper.lastError) throw new Error(data.clipper.lastError);
    return !data.clipper.processing && data.clips.find(c => c.caption === 'Clean');
  });
  assert.equal(clean.hasCaptions, false);
  assert.equal(fs.readdirSync(cache).length, 2);
  await request('clips/' + first.id, { status: 'posted' }, 'PATCH');
  fs.copyFileSync(file, path.join(root, 'clips', 'copy.mp4'));
  const { added } = await request('clips/sync', {});
  assert.equal(added[0].sha256, first.sha256);
  const duplicate = await fetch(base + '/api/clips/' + added[0].id, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountId: assignments.find(c => c.id === first.id).accountId }),
  });
  assert.equal(duplicate.status, 400);
  assert.match((await duplicate.json()).error, /identical/);
  await go('history');
  await page.waitForSelector('[data-post="' + first.id + '"]');
  await go('dashboard');
  await page.waitForSelector('.agenda [data-post]');
  await page.mouse.move(800, 50);
  if (process.env.DASHBOARD_SCREENSHOT) await page.screenshot({ path: process.env.DASHBOARD_SCREENSHOT, animations: 'disabled' });
  await go('settings');
  await page.selectOption('#theme', 'dark');
  await go('dashboard');
  await request('clips/' + first.id, { status: 'queued' }, 'PATCH');
  await go('history');
  await page.getByText('Archived', { exact: false }).last().waitFor();
  await page.waitForFunction(() => !document.querySelector('#tab-overview [data-post]'));
  assert.match(await page.innerText('#tab-overview'), /Morning tips/);
  await go('dashboard');
  await page.mouse.move(800, 50);
  if (process.env.DASHBOARD_SCREENSHOT) await page.screenshot({ animations: 'disabled', path: process.env.DASHBOARD_SCREENSHOT.replace(/\.png$/, '-dark.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForSelector('.rail-small');
  assert.ok(await page.locator('.content-area').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.click('#toggleSidebar');
  await go('library');
  assert.equal(await page.isVisible('.sidebar'), false);
  assert.deepEqual(errors, []);
  console.log('Highlighted pixels', yellow, 'Assigned', assignments.length, 'Browser errors', errors.length);
} finally {
  if (errors.length) console.error(errors);
  await browser?.close();
  if (server && server.exitCode === null) {
    const closed = once(server, 'exit');
    server.kill();
    await closed;
  }
  if (fs.existsSync(backup)) {
    fs.copyFileSync(backup, isolated);
    assert.ok(fs.readFileSync(original).equals(fs.readFileSync(isolated)), 'Live store changed independently. Backup retained at ' + backup);
    console.log('Store restored in isolated test directory. Live store byte-identical.');
  }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
