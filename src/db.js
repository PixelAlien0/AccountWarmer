import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORAGE = process.env.ACCOUNTWARM_STORAGE || ROOT_DIR;
const DATA_DIR = path.join(STORAGE, 'data');
const PROFILES_DIR = path.join(STORAGE, 'profiles');
const CLIPS_DIR = path.join(STORAGE, 'clips');
const INPUT_DIR = path.join(STORAGE, 'input');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

const VALID_STATUSES = new Set(['new', 'warming', 'ready', 'captcha', 'disabled']);
const VALID_PLATFORMS = new Set(['tiktok', 'instagram']);
const VALID_CLIP_STATUSES = new Set(['queued', 'posted']);
const MAX_LOGS = 300;

export const DEFAULT_WARMER_CONFIG = {
  sessionMinutes: 15,
  minWatchSec: 8,
  maxWatchSec: 28,
  searchKeywordCount: 1,
  likeChance: 15,
  maxLikesPerSession: 5,
  saveChance: 5,
  maxSavesPerSession: 2,
  maxConcurrent: 2,
  closeBrowserOnFinish: true,
  readyThresholdMinutes: 45,
};

function clampInt(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function clampWarmerConfig(input = {}) {
  const base = { ...DEFAULT_WARMER_CONFIG, ...(input && typeof input === 'object' ? input : {}) };
  const minWatchSec = clampInt(base.minWatchSec, 3, 120, DEFAULT_WARMER_CONFIG.minWatchSec);
  const maxWatchSec = clampInt(base.maxWatchSec, minWatchSec, 180, Math.max(minWatchSec, DEFAULT_WARMER_CONFIG.maxWatchSec));
  return {
    sessionMinutes: clampInt(base.sessionMinutes, 1, 120, DEFAULT_WARMER_CONFIG.sessionMinutes),
    minWatchSec,
    maxWatchSec,
    searchKeywordCount: clampInt(base.searchKeywordCount, 0, 5, DEFAULT_WARMER_CONFIG.searchKeywordCount),
    likeChance: clampInt(base.likeChance, 0, 100, DEFAULT_WARMER_CONFIG.likeChance),
    maxLikesPerSession: clampInt(base.maxLikesPerSession, 0, 50, DEFAULT_WARMER_CONFIG.maxLikesPerSession),
    saveChance: clampInt(base.saveChance, 0, 100, DEFAULT_WARMER_CONFIG.saveChance),
    maxSavesPerSession: clampInt(base.maxSavesPerSession, 0, 30, DEFAULT_WARMER_CONFIG.maxSavesPerSession),
    maxConcurrent: clampInt(base.maxConcurrent, 1, 5, DEFAULT_WARMER_CONFIG.maxConcurrent),
    closeBrowserOnFinish: Boolean(base.closeBrowserOnFinish),
    readyThresholdMinutes: clampInt(base.readyThresholdMinutes, 1, 600, DEFAULT_WARMER_CONFIG.readyThresholdMinutes),
  };
}

export function normalizeClipPreset(input = {}) {
  return {
    highlightMode: ['transcript', 'audio_peaks', 'manual'].includes(input?.highlightMode) ? input.highlightMode : 'manual',
    framing: ['blur', 'crop', 'original'].includes(input?.framing) ? input.framing : 'blur',
    captionPreset: ['streamer_pop', 'editorial_clean', 'minimal', 'none'].includes(input?.captionPreset) ? input.captionPreset : 'none',
    defaultHashtags: typeof input?.defaultHashtags === 'string' ? input.defaultHashtags.trim() : '',
  };
}

function defaultStore() {
  return {
    portfolios: [{ id: 'default', name: 'General', keywords: [], clipPreset: normalizeClipPreset() }],
    accounts: [],
    proxies: [],
    clips: [],
    logs: [],
    warmerConfig: { ...DEFAULT_WARMER_CONFIG },
  };
}

function ensureDirs() {
  for (const dir of [DATA_DIR, PROFILES_DIR, CLIPS_DIR, INPUT_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function writeStore(store) {
  ensureDirs();
  const tmpPath = `${STORE_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

function readStore() {
  initStore();
  const raw = fs.readFileSync(STORE_PATH, 'utf8');
  const parsed = JSON.parse(raw);
  const store = {
    ...parsed,
    sources: Array.isArray(parsed.sources) ? parsed.sources : [],
    postedHashes: Array.isArray(parsed.postedHashes) ? parsed.postedHashes : [],
    portfolios: Array.isArray(parsed.portfolios) && parsed.portfolios.length
      ? parsed.portfolios
      : [{ id: 'default', name: 'General', keywords: [] }],
    accounts: Array.isArray(parsed.accounts)
      ? parsed.accounts.map((a) => ({ ...a, platform: normalizePlatform(a.platform) }))
      : [],
    proxies: Array.isArray(parsed.proxies) ? parsed.proxies : [],
    clips: Array.isArray(parsed.clips) ? parsed.clips : [],
    logs: Array.isArray(parsed.logs) ? parsed.logs : [],
    warmerConfig: clampWarmerConfig(parsed.warmerConfig),
  };
  if (!store.portfolios.some((p) => p.id === 'default')) {
    store.portfolios.unshift({ id: 'default', name: 'General', keywords: [] });
  }
  for (const p of store.portfolios) p.clipPreset = normalizeClipPreset(p.clipPreset);
  return store;
}

function normalizeKeywords(input) {
  if (Array.isArray(input)) {
    return input.map((k) => String(k).trim()).filter(Boolean);
  }
  if (typeof input === 'string') {
    return input.split(',').map((k) => k.trim()).filter(Boolean);
  }
  return [];
}

function normalizeStatus(status) {
  const s = String(status || 'new').trim().toLowerCase();
  return VALID_STATUSES.has(s) ? s : 'new';
}

function normalizePlatform(platform) {
  const p = String(platform || 'tiktok').trim().toLowerCase();
  return VALID_PLATFORMS.has(p) ? p : 'tiktok';
}

export function getPaths() {
  return {
    rootDir: ROOT_DIR,
    dataDir: DATA_DIR,
    profilesDir: PROFILES_DIR,
    clipsDir: CLIPS_DIR,
    inputDir: INPUT_DIR,
    storePath: STORE_PATH,
  };
}

export function initStore() {
  ensureDirs();
  if (!fs.existsSync(STORE_PATH)) {
    writeStore(defaultStore());
  }
}

export function listPortfolios() {
  return readStore().portfolios;
}

export function getPortfolio(id) {
  return readStore().portfolios.find((p) => p.id === id) || null;
}

export function getWarmerConfig() {
  return readStore().warmerConfig;
}

export function updateWarmerConfig(patch = {}) {
  const store = readStore();
  store.warmerConfig = clampWarmerConfig({ ...store.warmerConfig, ...(patch || {}) });
  writeStore(store);
  return store.warmerConfig;
}

export function createPortfolio({ name, keywords, clipPreset }) {
  const trimmed = String(name || '').trim();
  if (!trimmed) {
    throw new Error('Portfolio name is required.');
  }
  const store = readStore();
  if (store.portfolios.some((p) => p.name.toLowerCase() === trimmed.toLowerCase())) {
    throw new Error(`Portfolio "${trimmed}" already exists.`);
  }
  const portfolio = {
    id: crypto.randomUUID(),
    name: trimmed,
    keywords: normalizeKeywords(keywords),
    clipPreset: normalizeClipPreset(clipPreset),
  };
  store.portfolios.push(portfolio);
  writeStore(store);
  return portfolio;
}

export function updatePortfolio(id, patch) {
  const store = readStore();
  const portfolio = store.portfolios.find(p => p.id === id);
  if (!portfolio) throw new Error('Portfolio not found.');
  if (patch.name !== undefined) {
    const name = String(patch.name ?? '').trim();
    if (!name) throw new Error('Portfolio name is required.');
    if (store.portfolios.some(p => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) {
      throw new Error('Portfolio name already exists.');
    }
    portfolio.name = name;
  }
  if (patch.keywords !== undefined) portfolio.keywords = normalizeKeywords(patch.keywords);
  portfolio.clipPreset = normalizeClipPreset({ ...portfolio.clipPreset, ...patch.clipPreset });
  writeStore(store);
  return portfolio;
}

export function deletePortfolio(id) {
  if (!id || id === 'default') {
    throw new Error('Cannot delete the default General portfolio.');
  }
  const store = readStore();
  const idx = store.portfolios.findIndex((p) => p.id === id);
  if (idx === -1) {
    throw new Error('Portfolio not found.');
  }
  const [removed] = store.portfolios.splice(idx, 1);
  for (const source of store.sources) {
    if (source.portfolioId === id) source.portfolioId = 'default';
  }
  for (const clip of store.clips) {
    if (clip.portfolioId === id) clip.portfolioId = 'default';
  }
  for (const acc of store.accounts) {
    if (acc.portfolioId === id) {
      acc.portfolioId = 'default';
    }
  }
  writeStore(store);
  return removed;
}

export function listAccounts({ portfolioId, search } = {}) {
  const store = readStore();
  let items = store.accounts;
  if (portfolioId && portfolioId !== 'all') {
    items = items.filter((a) => a.portfolioId === portfolioId);
  }
  if (search && String(search).trim()) {
    const q = String(search).trim().toLowerCase();
    items = items.filter((a) =>
      [a.username, a.platform, a.email, a.fullName, a.proxy, a.notes, ...(a.keywords || [])]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }
  return items;
}

export function getAccount(id) {
  const store = readStore();
  return store.accounts.find((a) => a.id === id) || null;
}

export function createAccount(data = {}) {
  const username = String(data.username || '').trim();
  if (!username) {
    throw new Error('Username is required.');
  }
  const store = readStore();
  const portfolioExists = store.portfolios.some((p) => p.id === data.portfolioId);
  const account = {
    id: crypto.randomUUID(),
    username,
    platform: normalizePlatform(data.platform),
    email: String(data.email || '').trim(),
    password: String(data.password || ''),
    fullName: String(data.fullName || '').trim(),
    portfolioId: portfolioExists ? data.portfolioId : 'default',
    proxy: String(data.proxy || '').trim(),
    keywords: normalizeKeywords(data.keywords),
    status: normalizeStatus(data.status),
    warmMinutes: Number.isFinite(Number(data.warmMinutes)) ? Math.max(0, Number(data.warmMinutes)) : 0,
    lastActiveAt: data.lastActiveAt || null,
    notes: String(data.notes || '').trim(),
    createdAt: new Date().toISOString(),
  };
  store.accounts.push(account);
  writeStore(store);
  return account;
}

export function updateAccount(id, patch = {}) {
  const store = readStore();
  const idx = store.accounts.findIndex((a) => a.id === id);
  if (idx === -1) {
    throw new Error('Account not found.');
  }
  const current = store.accounts[idx];
  const next = { ...current };

  if (patch.username !== undefined) {
    const username = String(patch.username).trim();
    if (!username) throw new Error('Username cannot be empty.');
    next.username = username;
  }
  if (patch.email !== undefined) next.email = String(patch.email).trim();
  if (patch.platform !== undefined) next.platform = normalizePlatform(patch.platform);
  if (patch.password !== undefined) next.password = String(patch.password);
  if (patch.fullName !== undefined) next.fullName = String(patch.fullName).trim();
  if (patch.portfolioId !== undefined) {
    next.portfolioId = store.portfolios.some((p) => p.id === patch.portfolioId)
      ? patch.portfolioId
      : 'default';
  }
  if (patch.proxy !== undefined) next.proxy = String(patch.proxy).trim();
  if (patch.keywords !== undefined) next.keywords = normalizeKeywords(patch.keywords);
  if (patch.status !== undefined) next.status = normalizeStatus(patch.status);
  if (patch.warmMinutes !== undefined && Number.isFinite(Number(patch.warmMinutes))) {
    next.warmMinutes = Math.max(0, Number(patch.warmMinutes));
  }
  if (patch.lastActiveAt !== undefined) next.lastActiveAt = patch.lastActiveAt;
  if (patch.notes !== undefined) next.notes = String(patch.notes).trim();

  store.accounts[idx] = next;
  writeStore(store);
  return next;
}

export function deleteAccounts(ids = []) {
  const idSet = new Set(Array.isArray(ids) ? ids : [ids]);
  const store = readStore();
  const removed = store.accounts.filter((a) => idSet.has(a.id));
  store.accounts = store.accounts.filter((a) => !idSet.has(a.id));
  writeStore(store);
  return removed;
}

export function listProxies() {
  return readStore().proxies;
}

export function addProxies(rawLines) {
  const lines = Array.isArray(rawLines)
    ? rawLines
    : String(rawLines || '').split(/\r?\n/);
  const cleaned = lines.map((l) => l.trim()).filter(Boolean);
  if (!cleaned.length) {
    return [];
  }
  const store = readStore();
  const existingRaw = new Set(store.proxies.map((p) => p.raw));
  const added = [];
  for (const raw of cleaned) {
    if (existingRaw.has(raw)) continue;
    existingRaw.add(raw);
    const entry = {
      id: crypto.randomUUID(),
      raw,
      status: 'untested',
      latencyMs: null,
      lastError: null,
      lastCheckedAt: null,
      createdAt: new Date().toISOString(),
    };
    store.proxies.push(entry);
    added.push(entry);
  }
  writeStore(store);
  return added;
}

export function updateProxy(id, patch = {}) {
  const store = readStore();
  const idx = store.proxies.findIndex((p) => p.id === id);
  if (idx === -1) {
    throw new Error('Proxy not found.');
  }
  store.proxies[idx] = { ...store.proxies[idx], ...patch };
  writeStore(store);
  return store.proxies[idx];
}

export function deleteProxy(id) {
  const store = readStore();
  const idx = store.proxies.findIndex((p) => p.id === id);
  if (idx === -1) {
    throw new Error('Proxy not found.');
  }
  const [removed] = store.proxies.splice(idx, 1);
  writeStore(store);
  return removed;
}

export function addLog({ level = 'info', accountId = null, message }) {
  const store = readStore();
  const entry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    level,
    accountId,
    message: String(message || ''),
  };
  store.logs.push(entry);
  if (store.logs.length > MAX_LOGS) {
    store.logs = store.logs.slice(-MAX_LOGS);
  }
  writeStore(store);
  return entry;
}

export function listLogs(limit = 100) {
  const logs = readStore().logs;
  const n = Math.max(1, Number(limit) || 100);
  return logs.slice(-n);
}

export function listSources() {
  return readStore().sources;
}

export function saveSource(source) {
  const store = readStore();
  if (source.portfolioId && !store.portfolios.some(p => p.id === source.portfolioId)) {
    throw new Error('Target portfolio not found.');
  }
  store.sources = store.sources.filter(item => item.name !== source.name);
  store.sources.push(source);
  writeStore(store);
}

export function listClips({ status, accountId } = {}) {
  let items = readStore().clips;
  if (status && status !== 'all') {
    items = items.filter((c) => c.status === status);
  }
  if (accountId && accountId !== 'all') {
    items = items.filter((c) => c.accountId === accountId);
  }
  return items;
}

export function getClip(id) {
  return readStore().clips.find((c) => c.id === id) || null;
}

// Prior versions stored only the first 12 hex characters of each digest.
function hashIndex(store, excludeId) {
  const exact = new Set();
  const prefixes = new Set();
  const key = (id, hash) => id + ':' + hash.toLowerCase();
  function add({ accountId, sha256 }) {
    if (!accountId || !sha256) return;
    exact.add(key(accountId, sha256));
    prefixes.add(key(accountId, sha256.slice(0, 12)));
  }
  store.postedHashes.forEach(add);
  for (const clip of store.clips) if (clip.id !== excludeId) add(clip);
  return {
    add,
    has(id, hash) {
      return hash.length === 12 ? prefixes.has(key(id, hash))
        : exact.has(key(id, hash)) || exact.has(key(id, hash.slice(0, 12)));
    },
  };
}

export class ClipAssignmentError extends Error {}

function checkAssignment(store, clip) {
  if (!clip.accountId) {
    if (clip.status === 'posted') throw new Error('Assign an account before marking posted.');
    return;
  }
  const account = store.accounts.find(a => a.id === clip.accountId);
  if (!account || account.status === 'disabled') throw new ClipAssignmentError('Account missing or disabled.');
  if (!clip.sha256) throw new Error('Missing clip hash. Re-import the clip.');
  if (hashIndex(store, clip.id).has(account.id, clip.sha256)) {
    throw new ClipAssignmentError('This account already has an identical clip assigned or posted.');
  }
}

export function checkUpload(clip) {
  if (clip.status === 'posted') throw new Error('Clip already posted.');
  checkAssignment(readStore(), clip);
}

export function archivedPosts() {
  return readStore().postedHashes.map(({ accountId, sha256, postedAt, filename, postTitle, revenueCents }) => ({
    accountId, postedAt, filename: filename || 'Clip ' + String(sha256).slice(0, 12),
    postTitle, revenueCents, status: 'posted', archived: true,
  }));
}

function rememberPosted(store, clip) {
  if (clip.status === 'posted' && clip.accountId && clip.sha256) {
    const { accountId, sha256, postedAt, filename, postTitle, revenueCents } = clip;
    store.postedHashes.push({ accountId, sha256, postedAt, filename, postTitle, revenueCents });
  }
}

export function autoAssignClips(portfolioId) {
  const store = readStore();
  if (!store.portfolios.some(p => p.id === portfolioId)) throw new Error('Select a target portfolio.');
  const eligible = store.accounts.filter(a => a.portfolioId === portfolioId && !['disabled', 'captcha'].includes(a.status));
  const ready = eligible.filter(a => a.status === 'ready');
  const pool = ready.length ? ready : eligible;
  if (!pool.length) throw new Error('No eligible accounts in this portfolio.');
  const hashes = hashIndex(store);
  const loads = new Map(pool.map(a => [a.id, 0]));
  for (const c of store.clips) {
    if (c.status === 'queued' && loads.has(c.accountId)) loads.set(c.accountId, loads.get(c.accountId) + 1);
  }
  let assigned = 0;
  let skipped = 0;
  let cursor = 0;
  for (const clip of [...store.clips].reverse()) {
    if (clip.status !== 'queued' || clip.accountId || (clip.portfolioId && clip.portfolioId !== portfolioId)) continue;
    let best = -1;
    for (let i = 0; i < pool.length && clip.sha256; i++) {
      const index = (cursor + i) % pool.length;
      const id = pool[index].id;
      if (hashes.has(id, clip.sha256)) continue;
      if (best < 0 || loads.get(id) < loads.get(pool[best].id)) best = index;
    }
    if (best < 0) {
      skipped++;
      continue;
    }
    clip.accountId = pool[best].id;
    clip.portfolioId = portfolioId;
    loads.set(clip.accountId, loads.get(clip.accountId) + 1);
    hashes.add(clip);
    cursor = (best + 1) % pool.length;
    assigned++;
  }
  if (assigned) writeStore(store);
  return { assigned, skipped };
}

export function createClip(data = {}) {
  const filename = String(data.filename || '').trim();
  if (!filename) {
    throw new Error('Clip filename is required.');
  }
  const store = readStore();
  const status = VALID_CLIP_STATUSES.has(data.status) ? data.status : 'queued';
  const clip = {
    id: crypto.randomUUID(),
    filename,
    sourceName: String(data.sourceName || 'imported').trim(),
    startSec: Number.isFinite(Number(data.startSec)) ? Number(data.startSec) : null,
    endSec: Number.isFinite(Number(data.endSec)) ? Number(data.endSec) : null,
    durationSec: Number.isFinite(Number(data.durationSec)) ? Math.max(0, Number(data.durationSec)) : 0,
    framing: ['blur', 'crop', 'original'].includes(data.framing) ? data.framing : 'blur',
    hasCaptions: Boolean(data.hasCaptions),
    portfolioId: data.portfolioId || null,
    accountId: data.accountId ? String(data.accountId) : null,
    status,
    caption: String(data.caption || '').trim(),
    sha256: String(data.sha256 || '').trim(),
    sizeBytes: Number.isFinite(Number(data.sizeBytes)) ? Math.max(0, Number(data.sizeBytes)) : 0,
    postedAt: status === 'posted' ? new Date().toISOString() : null,
    createdAt: new Date().toISOString(),
  };
  checkAssignment(store, clip);
  store.clips.unshift(clip);
  writeStore(store);
  return clip;
}

export function updateClip(id, patch = {}) {
  const store = readStore();
  const idx = store.clips.findIndex((c) => c.id === id);
  if (idx === -1) {
    throw new Error('Clip not found.');
  }
  const current = store.clips[idx];
  const next = { ...current };

  if (patch.accountId !== undefined) {
    next.accountId = patch.accountId ? String(patch.accountId) : null;
    if (current.status === 'posted' && next.accountId !== current.accountId) {
      throw new Error('Requeue this clip before changing the account.');
    }
    if (next.accountId) next.portfolioId = store.accounts.find(a => a.id === next.accountId)?.portfolioId;
  }
  if (patch.caption !== undefined) {
    next.caption = String(patch.caption || '').trim();
  }
  if (patch.plannedAt !== undefined) {
    const time = patch.plannedAt;
    if (time !== null && (typeof time !== 'string' || !Number.isFinite(Date.parse(time)))) {
      throw new Error('Invalid planned time.');
    }
    next.plannedAt = time === null ? null : new Date(time).toISOString();
  }
  if (patch.revenueCents !== undefined) {
    const amount = patch.revenueCents;
    if (amount !== null && (!Number.isSafeInteger(amount) || amount < 0 || amount > 99999999900)) {
      throw new Error('Invalid revenue amount.');
    }
    next.revenueCents = amount;
  }
  if (patch.postTitle !== undefined) next.postTitle = String(patch.postTitle).trim().slice(0, 160);
  if (patch.cover !== undefined) {
    const cover = patch.cover;
    if (cover !== null && (!Number.isFinite(cover?.time) || cover.time < 0 ||
        (current.durationSec && cover.time > current.durationSec + 0.5) ||
        typeof cover.headline !== 'string' || cover.headline.length > 90)) {
      throw new Error('Choose a frame inside the clip and a headline up to 90 characters.');
    }
    next.cover = cover && { time: cover.time, headline: cover.headline.trim() };
  }
  if (patch.status !== undefined && VALID_CLIP_STATUSES.has(patch.status)) {
    next.status = patch.status;
    next.postedAt = patch.status === 'posted' ? (current.postedAt || new Date().toISOString()) : null;
  }

  if (current.status === 'posted' && next.status === 'queued') {
    rememberPosted(store, current);
    next.accountId = null;
    next.revenueCents = null;
    next.plannedAt = null;
  } else if (next.accountId !== current.accountId || next.status !== current.status) {
    checkAssignment(store, next);
  }
  store.clips[idx] = next;
  writeStore(store);
  return next;
}

export function deleteClip(id) {
  const store = readStore();
  const idx = store.clips.findIndex((c) => c.id === id);
  if (idx === -1) {
    throw new Error('Clip not found.');
  }
  const [removed] = store.clips.splice(idx, 1);
  rememberPosted(store, removed);
  writeStore(store);
  return removed;
}
