import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { generateAss, sliceWords } from '../src/captions.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accountwarm-unit-'));
process.env.ACCOUNTWARM_STORAGE = dir;
const db = await import('../src/db.js');
const { importLocal, youtubeUrl } = await import('../src/importer.js');
const { suggestPeaks, suggestTranscript } = await import('../src/highlighter.js');
const { parseSegmentLines, sliceSrt } = await import('../src/clipper.js');
const { segmentLine } = await import('../public/ui/render.js');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const transcript = { segments: [{ words: ['before', 'hello', 'there', 'world.', 'after']
  .map((word, i) => ({ word, start: i, end: i + 1 })) }] };

test('word slicing clips both boundaries and highlights only the current word', () => {
  assert.deepEqual(sliceWords(transcript, 1.25, 3.5), [
    { text: 'hello', start: 0, end: 0.75 },
    { text: 'there', start: 0.75, end: 1.75 },
    { text: 'world.', start: 1.75, end: 2.25 },
  ]);
  const ass = generateAss(transcript, 1.25, 3.5, 'streamer_pop');
  assert.match(ass, /PlayResX: 1080/);
  assert.match(ass, /,240,1/);
  assert.doesNotMatch(ass, /BEFORE|AFTER/);
  const lines = ass.split('\n').filter(l => l.startsWith('Dialogue:'));
  assert.equal(lines.length, 3);
  assert.match(lines[1], /0:00:00\.75,0:00:01\.75.*HELLO \{\\1c.*\}THERE\{\\r\} WORLD\./);
  assert.match(lines[2], /0:00:02\.25/);
});

test('plain captions, empty ranges, escaping and SRT compatibility', () => {
  assert.equal(generateAss(transcript, 1, 4, 'none'), '');
  assert.equal(generateAss(transcript, 10, 15, 'minimal'), '');
  assert.match(generateAss(transcript, 1, 4, 'editorial_clean'), /Hello there world\./);
  const unsafe = { segments: [{ words: [{ word: '{\\pos(2,2)}\nDialogue:', start: 0, end: 1 }] }] };
  assert.doesNotMatch(generateAss(unsafe, 0, 1, 'minimal'), /\\pos|\nDialogue:$/);
  assert.match(sliceSrt('1\n00:00:02,000 --> 00:00:05,000\nTest', 3, 4), /00:00:00,000 --> 00:00:01,000/);
});

test('transcript scoring uses complete sentences, ranks hooks and searches the full text', () => {
  const segments = Array.from({ length: 12 }, (_, i) => ({
    text: i === 7 ? 'Why this keyword matters?' : 'More detail.', start: i * 10, end: i * 10 + 9,
  }));
  const hits = suggestTranscript({ segments });
  assert.match(hits[0].snippet, /keyword/);
  assert.ok(hits.every(r => r.startSec % 10 === 0 && r.endSec % 10 === 9
    && r.endSec - r.startSec >= 20 && r.endSec - r.startSec <= 55));
  assert.equal(suggestTranscript({ segments }, 'unrelated').length, 0);
  assert.match(suggestTranscript({ segments }, 'KEYWORD')[0].snippet, /keyword/);
  assert.deepEqual(suggestTranscript({ segments: [] }), []);
});

test('RMS groups nearby peaks, clamps edge ranges and ignores flat noise', () => {
  const levels = Array(180).fill(0.01);
  assert.deepEqual(suggestPeaks(levels), []);
  levels[1] = 0.5;
  levels[8] = 0.9;
  levels[179] = 0.7;
  const hits = suggestPeaks(levels);
  assert.deepEqual(hits.map(h => [h.startSec, h.endSec]), [[0, 30], [60, 90]]);
  assert.match(hits[0].snippet, /4\.25s/);
  assert.deepEqual(suggestPeaks(levels.slice(0, 30)), []);
});

test('suggested times round-trip through segment lines', () => {
  const item = { startSec: 60, endSec: 90.125, snippet: 'A | B' };
  assert.deepEqual(parseSegmentLines(segmentLine(item)), [{ startSec: 60, endSec: 90.125, caption: 'A | B' }]);
});

test('legacy records get defaults without rewriting on read and edits preserve fields', () => {
  db.initStore();
  const file = db.getPaths().storePath;
  const old = JSON.stringify({ custom: true, portfolios: [{ id: 'default', name: 'General', keywords: ['existing'] }] });
  fs.writeFileSync(file, old);
  assert.equal(db.listPortfolios()[0].clipPreset.captionPreset, 'none');
  assert.equal(fs.readFileSync(file, 'utf8'), old);
  const edited = db.updatePortfolio('default', { clipPreset: { framing: 'bad', highlightMode: 'transcript' } });
  assert.equal(edited.clipPreset.framing, 'blur');
  assert.equal(edited.clipPreset.highlightMode, 'transcript');
  assert.deepEqual(edited.keywords, ['existing']);
  assert.equal(JSON.parse(fs.readFileSync(file)).custom, true);
});

test('round robin respects target, existing load, short legacy hashes and posting history', () => {
  const other = db.createPortfolio({ name: 'Other' });
  const accounts = ['ready', 'disabled', 'ready', 'new', 'captcha'].map((status, i) =>
    db.createAccount({ username: String(i), status, platform: i === 2 ? 'instagram' : 'tiktok' }));
  const [a, , b] = accounts;
  const hash = 'a'.repeat(64);
  const make = (sha256, data = {}) => db.createClip({ filename: 'clip.mp4', sha256, ...data });
  const posted = make(hash.slice(0, 12), { accountId: a.id, status: 'posted' });
  const c1 = make(hash);
  const c2 = make(hash);
  const c3 = make('b'.repeat(64));
  const c4 = make('c'.repeat(64));
  const untouched = make('d'.repeat(64), { portfolioId: other.id });
  assert.deepEqual(db.autoAssignClips('default'), { assigned: 3, skipped: 1 });
  const assigned = c => db.getClip(c.id).accountId;
  assert.deepEqual([c1, c2, c3, c4, untouched].map(assigned), [b.id, null, a.id, b.id, null]);
  assert.throws(() => db.updateClip(c2.id, { accountId: b.id }), /identical/);
  assert.throws(() => db.updateClip(c2.id, { status: 'posted' }), /Assign/);
  db.deleteClip(posted.id);
  assert.throws(() => db.updateClip(c2.id, { accountId: a.id, status: 'posted' }), /identical/);
  db.updateClip(c1.id, { status: 'posted' });
  db.updateClip(c1.id, { status: 'queued' });
  assert.throws(() => make(hash, { accountId: b.id }), /identical/);
  assert.equal(db.autoAssignClips('default').assigned, 0);
  const added = make('e'.repeat(64));
  db.autoAssignClips('default');
  assert.equal(assigned(added), a.id);
  const fallback = db.createAccount({ username: 'fallback', portfolioId: other.id });
  db.autoAssignClips(other.id);
  assert.equal(assigned(untouched), fallback.id);
});

test('public assets follow the design constraints', () => {
  for (const file of fs.readdirSync('public', { recursive: true })) {
    const full = path.join('public', file);
    if (!fs.statSync(full).isFile()) continue;
    const text = fs.readFileSync(full, 'utf8');
    assert.doesNotMatch(text, /\p{Extended_Pictographic}|gradient\(|backdrop-filter|box-shadow|999px|#(?:3B82F6|2563EB)/iu, file);
    assert.doesNotMatch(text, /border-radius:\s*(?!\s*(?:0(?:px)?|var\(--radius\));)\S/i, file);
  }
});

test('YouTube links identify a single source across link types', () => {
  const canonical = 'https://www.youtube.com/watch?v=YE7VzlLtp-4';
  for (const url of [canonical + '&list=example', 'https://youtu.be/YE7VzlLtp-4?t=200',
    'https://www.youtube.com/shorts/YE7VzlLtp-4']) assert.equal(youtubeUrl(url), canonical);
  assert.throws(() => youtubeUrl('https://example.org/watch?v=YE7VzlLtp-4'));
  assert.throws(() => youtubeUrl('https://www.youtube.com/playlist?list=example'));
});

test('interrupted transfers leave no incomplete videos and duplicates keep the original', async () => {
  const { inputDir } = db.getPaths();
  const stream = Readable.from((async function* () {
    yield Buffer.from('partial');
    throw new Error('Interrupted transfer');
  })());
  await assert.rejects(importLocal(stream, 'unfinished.mp4'), /Interrupted transfer/);
  assert.deepEqual(fs.readdirSync(inputDir), []);
  const existing = path.join(inputDir, 'original.mp4');
  fs.writeFileSync(existing, 'original');
  await assert.rejects(importLocal(Readable.from('new'), 'original.mp4'), /Already/);
  assert.equal(fs.readFileSync(existing, 'utf8'), 'original');
  await assert.rejects(importLocal(Readable.from('new'), '../escape.mp4'), /valid filename/);
});

test('a late highlight in a three-hour source preserves seek times', () => {
  const segments = Array.from({ length: 1080 }, (_, i) => ({
    start: i * 10, end: i * 10 + 9.9, text: i === 1079 ? 'Closing question?' : 'Another example.',
  }));
  const [hit] = suggestTranscript({ segments }, 'closing');
  assert.equal(hit.endSec, 10799.9);
  assert.equal(parseSegmentLines(segmentLine(hit))[0].endSec, hit.endSec);
});

test('planned times and earnings validate, persist and move into post history once', () => {
  const account = db.createAccount({ username: 'publisher', status: 'ready' });
  const clip = db.createClip({ filename: 'calendar.mp4', accountId: account.id, sha256: 'f'.repeat(64) });
  const plannedAt = '2031-05-11T15:45:00+08:00';
  assert.throws(() => db.updateClip(clip.id, { plannedAt: 'invalid' }), /Invalid planned/);
  for (const revenueCents of [-1, 0.5, '50', Infinity]) {
    assert.throws(() => db.updateClip(clip.id, { revenueCents }), /Invalid revenue/);
  }
  db.updateClip(clip.id, { plannedAt, revenueCents: 1234 });
  db.updateClip(clip.id, { postTitle: 'Saved title' });
  assert.equal(db.getClip(clip.id).plannedAt, '2031-05-11T07:45:00.000Z');
  assert.equal(db.getClip(clip.id).revenueCents, 1234);
  db.updateClip(clip.id, { status: 'posted' });
  const requeued = db.updateClip(clip.id, { status: 'queued' });
  assert.equal(requeued.plannedAt, null);
  assert.equal(requeued.revenueCents, null);
  const archived = db.archivedPosts().filter(p => p.accountId === account.id);
  assert.equal(archived.length, 1);
  assert.equal(archived[0].postTitle, 'Saved title');
  assert.equal(archived[0].revenueCents, 1234);
});
