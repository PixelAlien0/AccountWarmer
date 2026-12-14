import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addLog,
  archivedPosts,
  autoAssignClips,
  checkUpload,
  addProxies,
  createAccount,
  createPortfolio,
  deleteAccounts,
  deleteClip,
  deletePortfolio,
  deleteProxy,
  getAccount,
  getClip,
  getPaths,
  initStore,
  listAccounts,
  listClips,
  listLogs,
  listPortfolios,
  listProxies,
  updateAccount,
  updateClip,
  updatePortfolio,
  updateProxy,
  updateWarmerConfig,
} from './src/db.js';
import {
  getClipperState,
  getToolCapabilities,
  getUploaderUrl,
  listInputVideos,
  onClipperEvent,
  probeMedia,
  startClipBatch,
  syncClipsFolder,
} from './src/clipper.js';
import { analyzeClips, cachedTranscript, hasTranscript, updateTranscriptWords } from './src/highlighter.js';
import { inspectYoutube, startImport, importStatus, sourceLibrary, importLocal } from './src/importer.js';
import { resolveInput } from './src/mediaTools.js';
import {
  closeAllBrowsers,
  closeBrowser,
  getRunningAccountIds,
  isBrowserRunning,
  launchBrowser,
  onEvent,
} from './src/browserManager.js';
import {
  getAccountWarmerState,
  getWarmerStatus,
  onWarmerEvent,
  startWarmer,
  stopAllWarmers,
  stopWarmer,
} from './src/warmer.js';
import { maskProxy, testProxyConnection } from './src/proxyParser.js';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 3847;

initStore();

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(PUBLIC_DIR));

const sseClients = new Set();

function broadcast(eventName, data) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    res.write(payload);
  }
}

function logAndBroadcast(level, message, accountId = null) {
  const entry = addLog({ level, accountId, message });
  broadcast('log', entry);
  return entry;
}

onEvent((evt) => {
  if (evt.type === 'browser_opened') {
    logAndBroadcast('info', `Browser opened for ${evt.username || evt.accountId}`, evt.accountId);
    broadcast('browser_opened', evt);
    broadcast('state_changed', { reason: 'browser_opened' });
  } else if (evt.type === 'browser_closed') {
    logAndBroadcast('info', `Browser closed for ${evt.username || evt.accountId}`, evt.accountId);
    broadcast('browser_closed', evt);
    broadcast('state_changed', { reason: 'browser_closed' });
  } else if (evt.type === 'browser_nav_error') {
    logAndBroadcast('warn', `Navigation warning (${evt.username || evt.accountId}): ${evt.error}`, evt.accountId);
  }
});

onWarmerEvent((evt) => {
  if (evt.type === 'warmer_log') {
    logAndBroadcast(evt.level, evt.message, evt.accountId);
  } else if (evt.type === 'warmer_captcha') {
    logAndBroadcast('warn', evt.message, evt.accountId);
    broadcast('warmer_captcha', evt);
    broadcast('warmer_updated', getWarmerStatus());
    broadcast('state_changed', { reason: 'warmer_captcha' });
  } else if (evt.type === 'warmer_updated' || evt.type === 'warmer_finished') {
    broadcast('warmer_updated', getWarmerStatus());
    broadcast('state_changed', { reason: evt.type });
  }
});

onClipperEvent((evt) => {
  if (evt.type === 'clip_log') {
    logAndBroadcast(evt.level, evt.message);
  } else if (evt.type === 'clip_progress' || evt.type === 'clip_created') {
    broadcast('clips_updated', { clipper: getClipperState() });
    if (evt.type === 'clip_created') {
      broadcast('state_changed', { reason: 'clip_created' });
    }
  }
});

function csvEscape(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildAccountSummary(allAccounts) {
  const runningSet = new Set(getRunningAccountIds());
  let ready = 0;
  let warming = 0;
  let captcha = 0;
  let newCount = 0;
  let running = 0;

  for (const acc of allAccounts) {
    if (acc.status === 'ready') ready += 1;
    else if (acc.status === 'warming') warming += 1;
    else if (acc.status === 'captcha') captcha += 1;
    else if (acc.status === 'new') newCount += 1;
    if (runningSet.has(acc.id)) running += 1;
  }

  return {
    total: allAccounts.length,
    ready,
    warming,
    captcha,
    newCount,
    running,
  };
}

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
  sseClients.add(res);

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    runningBrowsers: getRunningAccountIds(),
  });
});

app.get('/api/portfolios', (req, res) => {
  const portfolios = listPortfolios();
  const accounts = listAccounts();
  const counts = {};
  for (const acc of accounts) {
    counts[acc.portfolioId] = (counts[acc.portfolioId] || 0) + 1;
  }
  res.json({
    portfolios: portfolios.map((p) => ({
      ...p,
      accountCount: counts[p.id] || 0,
    })),
    totalAccounts: accounts.length,
  });
});

app.post('/api/portfolios', (req, res) => {
  try {
    const portfolio = createPortfolio(req.body || {});
    logAndBroadcast('info', `Created portfolio "${portfolio.name}"`);
    broadcast('state_changed', { reason: 'portfolio_created' });
    res.status(201).json({ portfolio });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/portfolios/:id', (req, res) => {
  try {
    const portfolio = updatePortfolio(req.params.id, req.body || {});
    broadcast('state_changed', { reason: 'portfolio_updated' });
    res.json({ portfolio });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/portfolios/:id', (req, res) => {
  try {
    const removed = deletePortfolio(req.params.id);
    logAndBroadcast('info', `Deleted portfolio "${removed.name}"`);
    broadcast('state_changed', { reason: 'portfolio_deleted' });
    res.json({ removed });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/accounts', (req, res) => {
  const { portfolioId, search } = req.query;
  const allAccounts = listAccounts();
  const filtered = listAccounts({ portfolioId, search });

  res.json({
    accounts: filtered.map((acc) => ({
      ...acc,
      proxyMasked: maskProxy(acc.proxy),
      browserRunning: isBrowserRunning(acc.id),
      warmerState: getAccountWarmerState(acc.id),
    })),
    summary: buildAccountSummary(allAccounts),
  });
});

app.post('/api/accounts', (req, res) => {
  try {
    const account = createAccount(req.body || {});
    logAndBroadcast('info', `Added account "${account.username}"`, account.id);
    broadcast('state_changed', { reason: 'account_created' });
    res.status(201).json({
      account: {
        ...account,
        proxyMasked: maskProxy(account.proxy),
        browserRunning: isBrowserRunning(account.id),
        warmerState: getAccountWarmerState(account.id),
      },
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/accounts/:id', (req, res) => {
  try {
    const account = updateAccount(req.params.id, req.body || {});
    logAndBroadcast('info', `Updated account "${account.username}"`, account.id);
    broadcast('state_changed', { reason: 'account_updated' });
    res.json({
      account: {
        ...account,
        proxyMasked: maskProxy(account.proxy),
        browserRunning: isBrowserRunning(account.id),
        warmerState: getAccountWarmerState(account.id),
      },
    });
  } catch (err) {
    const status = err.message === 'Account not found.' ? 404 : 400;
    res.status(status).json({ error: err.message });
  }
});

app.delete('/api/accounts', async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const deleteProfiles = Boolean(req.body?.deleteProfiles);
    if (!ids.length) {
      return res.status(400).json({ error: 'No account IDs provided.' });
    }

    for (const id of ids) {
      stopWarmer(id);
      await closeBrowser(id);
    }

    const removed = deleteAccounts(ids);
    if (deleteProfiles) {
      const { profilesDir } = getPaths();
      for (const acc of removed) {
        const profilePath = path.join(profilesDir, acc.id);
        fs.rmSync(profilePath, { recursive: true, force: true });
      }
    }

    logAndBroadcast('info', `Deleted ${removed.length} account(s)`);
    broadcast('state_changed', { reason: 'accounts_deleted' });
    res.json({ removedCount: removed.length, removedIds: removed.map((a) => a.id) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/accounts/export', (req, res) => {
  const format = String(req.query.format || 'json').toLowerCase();
  const portfolioId = req.query.portfolioId;
  const search = req.query.search;
  const accounts = listAccounts({ portfolioId, search });
  const portfolios = new Map(listPortfolios().map((p) => [p.id, p.name]));

  if (format === 'csv') {
    const headers = [
      'id',
      'username',
      'platform',
      'email',
      'password',
      'fullName',
      'portfolio',
      'proxy',
      'keywords',
      'status',
      'warmMinutes',
      'lastActiveAt',
      'notes',
      'createdAt',
    ];
    const lines = [headers.join(',')];
    for (const acc of accounts) {
      lines.push(
        [
          acc.id,
          acc.username,
          acc.platform || 'tiktok',
          acc.email,
          acc.password,
          acc.fullName,
          portfolios.get(acc.portfolioId) || 'General',
          acc.proxy,
          (acc.keywords || []).join('; '),
          acc.status,
          acc.warmMinutes,
          acc.lastActiveAt || '',
          acc.notes,
          acc.createdAt,
        ]
          .map(csvEscape)
          .join(',')
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="accounts-export.csv"');
    return res.send(lines.join('\r\n'));
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="accounts-export.json"');
  return res.send(JSON.stringify(accounts, null, 2));
});

app.post('/api/accounts/:id/browser/launch', async (req, res) => {
  const account = getAccount(req.params.id);
  if (!account) {
    return res.status(404).json({ error: 'Account not found.' });
  }
  try {
    const startUrl = req.body?.startUrl || undefined;
    const result = await launchBrowser(account, { startUrl });
    updateAccount(account.id, { lastActiveAt: new Date().toISOString() });
    broadcast('state_changed', { reason: 'browser_launched' });
    res.json({ ok: true, ...result });
  } catch (err) {
    logAndBroadcast('error', `Failed to launch browser for ${account.username}: ${err.message}`, account.id);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/accounts/:id/browser/close', async (req, res) => {
  const account = getAccount(req.params.id);
  if (!account) {
    return res.status(404).json({ error: 'Account not found.' });
  }
  const closed = await closeBrowser(account.id);
  broadcast('state_changed', { reason: 'browser_closed_manual' });
  res.json({ ok: true, closed });
});

app.get('/api/proxies', (req, res) => {
  const proxies = listProxies().map((p) => ({
    ...p,
    masked: maskProxy(p.raw),
  }));
  res.json({ proxies });
});

app.post('/api/proxies', (req, res) => {
  try {
    const lines = req.body?.lines || '';
    const added = addProxies(lines);
    logAndBroadcast('info', `Added ${added.length} proxy entry(s)`);
    broadcast('state_changed', { reason: 'proxies_added' });
    res.status(201).json({ added });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/proxies/:id/test', async (req, res) => {
  const proxy = listProxies().find((p) => p.id === req.params.id);
  if (!proxy) {
    return res.status(404).json({ error: 'Proxy not found.' });
  }
  const result = await testProxyConnection(proxy.raw);
  const updated = updateProxy(proxy.id, {
    status: result.ok ? 'ok' : 'failed',
    latencyMs: result.latencyMs,
    lastError: result.error,
    lastCheckedAt: new Date().toISOString(),
  });
  logAndBroadcast(
    result.ok ? 'info' : 'warn',
    `Proxy test (${maskProxy(proxy.raw)}): ${result.ok ? `OK (${result.latencyMs}ms)` : result.error}`
  );
  broadcast('state_changed', { reason: 'proxy_tested' });
  res.json({ proxy: { ...updated, masked: maskProxy(updated.raw) }, result });
});

app.delete('/api/proxies/:id', (req, res) => {
  try {
    const removed = deleteProxy(req.params.id);
    logAndBroadcast('info', `Deleted proxy ${maskProxy(removed.raw)}`);
    broadcast('state_changed', { reason: 'proxy_deleted' });
    res.json({ removed });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

app.get('/api/logs', (req, res) => {
  const limit = Number(req.query.limit) || 100;
  res.json({ logs: listLogs(limit) });
});

app.get('/api/warmer/status', (req, res) => {
  res.json(getWarmerStatus());
});

app.patch('/api/warmer/config', (req, res) => {
  try {
    const config = updateWarmerConfig(req.body || {});
    logAndBroadcast('info', 'Updated warmer settings');
    broadcast('warmer_updated', getWarmerStatus());
    res.json({ config });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/warmer/start', (req, res) => {
  const accountIds = Array.isArray(req.body?.accountIds) ? req.body.accountIds.filter(Boolean) : [];
  if (!accountIds.length) {
    return res.status(400).json({ error: 'Select at least one account ID to start warming.' });
  }
  const result = startWarmer(accountIds, req.body?.config || null);
  res.json({ ok: true, ...result, status: getWarmerStatus() });
});

app.post('/api/warmer/stop', (req, res) => {
  if (req.body?.all) {
    const stopped = stopAllWarmers();
    return res.json({ ok: true, ...stopped, status: getWarmerStatus() });
  }
  const accountId = req.body?.accountId;
  if (!accountId) {
    return res.status(400).json({ error: 'Provide accountId or { all: true }.' });
  }
  const stopped = stopWarmer(accountId);
  return res.json({ ok: true, stopped, status: getWarmerStatus() });
});

app.get('/api/clips/status', (req, res) => {
  const allClips = listClips();
  const filtered = listClips({
    status: req.query.status,
    accountId: req.query.accountId,
  });
  let queued = 0;
  let posted = 0;
  for (const c of allClips) {
    if (c.status === 'posted') posted += 1;
    else queued += 1;
  }
  res.json({
    capabilities: getToolCapabilities(),
    clipper: getClipperState(),
    inputFiles: listInputVideos(),
    clips: filtered,
    archivedPosts: archivedPosts(),
    summary: {
      total: allClips.length,
      queued,
      posted,
    },
  });
});

app.get('/api/sources', async (req, res) => {
  try { res.json({ sources: await sourceLibrary() }); }
  catch (err) { res.status(400).json({ error: err.message }); }
});
app.post('/api/sources/local', async (req, res) => {
  try {
    if (!req.is('application/octet-stream')) throw new Error('Select a video file.');
    const source = await importLocal(req, req.query.name, req.query.portfolioId);
    res.status(201).json({ source });
  } catch (err) { res.status(400).json({ error: err.message }); }
});
app.post('/api/sources/youtube/inspect', async (req, res) => {
  try { res.json(await inspectYoutube(req.body?.url)); }
  catch (err) { res.status(400).json({ error: err.message }); }
});
app.post('/api/sources/youtube/import', (req, res) => {
  try { res.status(202).json(startImport(req.body || {})); }
  catch (err) { res.status(400).json({ error: err.message }); }
});
app.get('/api/sources/youtube/status', (req, res) => res.json(importStatus()));
app.get('/api/sources/media', (req, res) => {
  try { res.sendFile(resolveInput(req.query.filename)); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

app.post('/api/clips/analyze', async (req, res) => {
  try {
    const suggestions = await analyzeClips(req.body || {});
    res.json({ suggestions });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/clips/transcript', (req, res) => {
  try {
    const transcript = cachedTranscript(req.query.sourceFilename);
    if (!transcript) return res.status(404).json({ error: 'Analyze the transcript first.' });
    res.json({ transcript });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/clips/transcript', (req, res) => {
  try {
    res.json({ transcript: updateTranscriptWords(req.body?.sourceFilename, req.body?.edits) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/clips/auto-assign', (req, res) => {
  try {
    const result = autoAssignClips(req.body?.portfolioId);
    broadcast('clips_updated', { clipper: getClipperState() });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/clips/probe', async (req, res) => {
  try {
    const fullPath = resolveInput(req.body?.filename);
    const info = await probeMedia(fullPath);
    res.json({ info, hasTranscript: hasTranscript(req.body.filename) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/clips/process', async (req, res) => {
  try {
    const result = await startClipBatch(req.body || {});
    broadcast('clips_updated', { clipper: getClipperState() });
    res.status(202).json({ ok: true, ...result, clipper: getClipperState() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/clips/sync', async (req, res) => {
  try {
    const added = await syncClipsFolder();
    broadcast('clips_updated', { clipper: getClipperState() });
    res.json({ ok: true, added });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/clips/:id', (req, res) => {
  try {
    const clip = updateClip(req.params.id, req.body || {});
    broadcast('clips_updated', { clipper: getClipperState() });
    res.json({ clip });
  } catch (err) {
    const status = err.message === 'Clip not found.' ? 404 : 400;
    res.status(status).json({ error: err.message });
  }
});

app.post('/api/clips/:id/open-uploader', async (req, res) => {
  const clip = getClip(req.params.id);
  if (!clip) return res.status(404).json({ error: 'Clip not found.' });
  if (!clip.accountId) {
    return res.status(400).json({ error: 'Assign an account to this clip before opening the uploader.' });
  }
  try {
    checkUpload(clip);
  } catch (err) {
    return res.status(409).json({ error: err.message });
  }
  const account = getAccount(clip.accountId);
  if (!account) {
    return res.status(404).json({ error: 'Assigned account not found.' });
  }
  try {
    const url = getUploaderUrl(account);
    const result = await launchBrowser(account, { startUrl: url });
    logAndBroadcast('info', `Opened uploader for "${account.username}" (${clip.filename})`, account.id);
    broadcast('state_changed', { reason: 'uploader_opened' });
    res.json({ ok: true, url, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/clips/:id/media', (req, res) => {
  const clip = getClip(req.params.id);
  if (!clip) return res.status(404).json({ error: 'Clip not found.' });
  const { clipsDir } = getPaths();
  const fullPath = path.join(clipsDir, path.basename(clip.filename));
  if (!fs.existsSync(fullPath)) {
    return res.status(404).json({ error: 'Clip file missing on disk.' });
  }
  res.sendFile(fullPath);
});

app.delete('/api/clips/:id', (req, res) => {
  try {
    const removed = deleteClip(req.params.id);
    if (req.query.keepFile !== 'true') {
      const { clipsDir } = getPaths();
      const fullPath = path.join(clipsDir, path.basename(removed.filename));
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    }
    logAndBroadcast('info', `Deleted clip "${removed.filename}"`);
    broadcast('clips_updated', { clipper: getClipperState() });
    res.json({ removed });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

const server = app.listen(PORT, HOST, () => {
  console.log(`AccountWarm dashboard running at http://${HOST}:${PORT}`);
});

async function shutdown(signal) {
  console.log(`\nShutting down (${signal})...`);
  stopAllWarmers();
  await closeAllBrowsers();
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
