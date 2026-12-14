import { EventEmitter } from 'node:events';
import {
  clampWarmerConfig,
  getAccount,
  getPortfolio,
  getWarmerConfig,
  updateAccount,
} from './db.js';
import { closeBrowser, launchBrowser } from './browserManager.js';

const CAPTCHA_SELECTORS = [
  '#captcha-verify-image',
  '[id*="captcha-verify"]',
  '.captcha-verify-container',
  'iframe[src*="captcha"]',
  'div[class*="captcha_verify"]',
];

const CAPTCHA_TEXT_RE = /verify to continue|drag the slider|select two objects|slide to complete the puzzle|captcha/i;
const IG_CHALLENGE_TEXT_RE = /we suspect automated behavior|confirm it's you|help us confirm|enter the code|verify your account|suspicious login|account suspended/i;

const activeJobs = new Map();
const queuedJobs = [];
const bus = new EventEmitter();

export function onWarmerEvent(fn) {
  bus.on('event', fn);
  return () => bus.off('event', fn);
}

function emitEvent(type, payload = {}) {
  bus.emit('event', { type, ...payload, timestamp: new Date().toISOString() });
}

function emitLog(level, message, accountId = null) {
  emitEvent('warmer_log', { level, message, accountId });
}

function randInt(min, max) {
  const lo = Math.ceil(min);
  const hi = Math.floor(max);
  return Math.floor(Math.random() * (hi - lo + 1)) + lo;
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function resolveKeywords(account, portfolio) {
  const merged = [
    ...(Array.isArray(account?.keywords) ? account.keywords : []),
    ...(Array.isArray(portfolio?.keywords) ? portfolio.keywords : []),
  ];
  const seen = new Set();
  const result = [];
  for (const raw of merged) {
    const kw = String(raw || '').trim();
    if (!kw) continue;
    const key = kw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(kw);
  }
  return result;
}

export function hasCaptchaText(text) {
  return CAPTCHA_TEXT_RE.test(String(text || ''));
}

export function hasInstagramChallengeText(text) {
  return IG_CHALLENGE_TEXT_RE.test(String(text || ''));
}

async function detectCaptcha(page) {
  if (!page || page.isClosed()) return false;
  try {
    for (const selector of CAPTCHA_SELECTORS) {
      const visible = await page.locator(selector).first().isVisible().catch(() => false);
      if (visible) return true;
    }
    const bodyText = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"], [class*="captcha" i], [id*="captcha" i]');
      const target = dialog || document.body;
      return target ? (target.innerText || '').slice(0, 4000) : '';
    }).catch(() => '');
    return hasCaptchaText(bodyText);
  } catch {
    return false;
  }
}

async function hasLoginWall(page) {
  if (!page || page.isClosed()) return false;
  try {
    return await page
      .locator('[data-e2e="login-modal"], #loginContainer')
      .first()
      .isVisible()
      .catch(() => false);
  } catch {
    return false;
  }
}

async function sleepCancellable(ms, job) {
  const end = Date.now() + Math.max(0, ms);
  while (Date.now() < end) {
    if (job.stopRequested || job.page?.isClosed()) {
      return false;
    }
    const remaining = end - Date.now();
    await new Promise((r) => setTimeout(r, Math.min(250, Math.max(1, remaining))));
  }
  return !job.stopRequested && !job.page?.isClosed();
}

async function humanMouseJitter(page) {
  if (!page || page.isClosed()) return;
  try {
    const vp = page.viewportSize() || { width: 1280, height: 800 };
    const x = randInt(Math.floor(vp.width * 0.25), Math.floor(vp.width * 0.75));
    const y = randInt(Math.floor(vp.height * 0.25), Math.floor(vp.height * 0.75));
    await page.mouse.move(x, y, { steps: randInt(4, 10) }).catch(() => {});
  } catch {
    // Ignore transient mouse errors
  }
}

async function watchCurrentVideo(page, job, { minWatchSec, maxWatchSec }) {
  let durationSec = randInt(minWatchSec, maxWatchSec);
  if (Math.random() < 0.2) {
    durationSec += randInt(5, 15);
  }
  const totalMs = durationSec * 1000;
  const halfMs = Math.floor(totalMs / 2);

  if (!(await sleepCancellable(halfMs, job))) return false;
  if (Math.random() < 0.6) {
    await humanMouseJitter(page);
  }
  if (!(await sleepCancellable(totalMs - halfMs, job))) return false;
  return true;
}

async function tryLikeVideo(page, job) {
  if (await hasLoginWall(page)) return false;
  const locator = page.locator('[data-e2e="like-icon"], [data-e2e="browse-like-icon"]').first();
  const visible = await locator.isVisible().catch(() => false);
  if (!visible) return false;

  const alreadyLiked = await locator
    .evaluate((el) => {
      const btn = el.closest('button') || el;
      const pressed = btn.getAttribute('aria-pressed');
      if (pressed === 'true') return true;
      const svg = el.querySelector('svg') || btn.querySelector('svg');
      const fill = svg ? getComputedStyle(svg).color || svg.getAttribute('fill') || '' : '';
      return /254,\s*44,\s*85|#fe2c55/i.test(fill);
    })
    .catch(() => false);

  if (alreadyLiked) return false;
  await locator.click({ timeout: 3000 }).catch(() => {});
  job.likesDone += 1;
  emitLog('info', `${job.username}: Liked video (${job.likesDone}/${job.config.maxLikesPerSession})`, job.accountId);
  return true;
}

async function trySaveVideo(page, job) {
  if (await hasLoginWall(page)) return false;
  const locator = page
    .locator('[data-e2e="bookmark-icon"], button[aria-label*="Favorite" i], button[aria-label*="Bookmark" i]')
    .first();
  const visible = await locator.isVisible().catch(() => false);
  if (!visible) return false;

  const alreadySaved = await locator
    .evaluate((el) => {
      const btn = el.closest('button') || el;
      return btn.getAttribute('aria-pressed') === 'true';
    })
    .catch(() => false);

  if (alreadySaved) return false;
  await locator.click({ timeout: 3000 }).catch(() => {});
  job.savesDone += 1;
  emitLog('info', `${job.username}: Saved video (${job.savesDone}/${job.config.maxSavesPerSession})`, job.accountId);
  return true;
}

async function advanceVideo(page) {
  if (!page || page.isClosed()) return;
  if (Math.random() < 0.7) {
    await page.keyboard.press('ArrowDown').catch(() => {});
  } else {
    await page.mouse.wheel(0, randInt(700, 950)).catch(() => {});
  }
}

function handleCaptchaTriggered(job) {
  job.reason = 'captcha';
  job.stopRequested = true;
  updateAccount(job.accountId, {
    status: 'captcha',
    lastActiveAt: new Date().toISOString(),
  });
  emitEvent('warmer_captcha', {
    accountId: job.accountId,
    username: job.username,
    message: `CAPTCHA detected for ${job.username}. Session paused — solve manually in the open browser.`,
  });
}

async function runNicheSearchPhase(page, job, keywords) {
  const count = Math.min(job.config.searchKeywordCount, keywords.length);
  if (count <= 0) return;

  const selected = shuffle(keywords).slice(0, count);
  job.phase = 'niche_search';
  emitEvent('warmer_updated', {});

  for (const kw of selected) {
    if (job.stopRequested || page.isClosed() || Date.now() >= job.targetEndAt) break;

    emitLog('info', `${job.username}: Searching niche keyword "${kw}"`, job.accountId);
    const searchUrl = `https://www.tiktok.com/search/video?q=${encodeURIComponent(kw)}`;
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    if (!(await sleepCancellable(randInt(2200, 4000), job))) break;

    if (await detectCaptcha(page)) {
      handleCaptchaTriggered(job);
      break;
    }

    job.keywordsSearched += 1;
    await page.mouse.wheel(0, randInt(300, 650)).catch(() => {});
    if (!(await sleepCancellable(randInt(1000, 2000), job))) break;

    const firstVideo = page.locator('a[href*="/video/"]').first();
    const hasVideo = await firstVideo.isVisible().catch(() => false);
    if (!hasVideo) {
      emitLog('warn', `${job.username}: No video results clicked for "${kw}", continuing to FYP`, job.accountId);
      continue;
    }

    await firstVideo.click({ timeout: 5000 }).catch(() => {});
    if (!(await sleepCancellable(randInt(1500, 2500), job))) break;

    const videosToWatch = randInt(2, 3);
    for (let i = 0; i < videosToWatch; i += 1) {
      if (job.stopRequested || page.isClosed() || Date.now() >= job.targetEndAt) break;
      if (await detectCaptcha(page)) {
        handleCaptchaTriggered(job);
        return;
      }

      const ok = await watchCurrentVideo(page, job, job.config);
      if (!ok) break;
      job.videosWatched += 1;
      emitEvent('warmer_updated', {});

      if (i < videosToWatch - 1) {
        await page.keyboard.press('ArrowDown').catch(() => {});
        if (!(await sleepCancellable(randInt(1000, 2000), job))) break;
      }
    }
  }
}

async function runFypLoop(page, job) {
  job.phase = 'fyp_loop';
  emitEvent('warmer_updated', {});

  while (Date.now() < job.targetEndAt && !job.stopRequested && !page.isClosed()) {
    if (!page.url().includes('/foryou')) {
      await page.goto('https://www.tiktok.com/foryou', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
      if (!(await sleepCancellable(randInt(2500, 4000), job))) break;
    }

    if (await detectCaptcha(page)) {
      handleCaptchaTriggered(job);
      break;
    }

    const watched = await watchCurrentVideo(page, job, job.config);
    if (!watched) break;

    if (await detectCaptcha(page)) {
      handleCaptchaTriggered(job);
      break;
    }

    if (job.likesDone < job.config.maxLikesPerSession && Math.random() * 100 < job.config.likeChance) {
      await tryLikeVideo(page, job);
    }

    if (job.savesDone < job.config.maxSavesPerSession && Math.random() * 100 < job.config.saveChance) {
      await trySaveVideo(page, job);
    }

    job.videosWatched += 1;
    emitEvent('warmer_updated', {});

    await advanceVideo(page);
    if (!(await sleepCancellable(randInt(900, 2100), job))) break;
  }
}

async function detectInstagramChallenge(page) {
  if (!page || page.isClosed()) return false;
  try {
    const url = page.url();
    if (/\/challenge\/|\/checkpoint\/|\/accounts\/suspended\//i.test(url)) {
      return true;
    }
    const captchaFrame = await page.locator('iframe[src*="captcha"]').first().isVisible().catch(() => false);
    if (captchaFrame) return true;
    const bodyText = await page
      .evaluate(() => (document.body ? (document.body.innerText || '').slice(0, 4000) : ''))
      .catch(() => '');
    return hasInstagramChallengeText(bodyText);
  } catch {
    return false;
  }
}

async function hasInstagramLoginWall(page) {
  if (!page || page.isClosed()) return false;
  try {
    return await page.locator('input[name="username"]').first().isVisible().catch(() => false);
  } catch {
    return false;
  }
}

async function tryInstagramLike(page, job) {
  if (await hasInstagramLoginWall(page)) return false;
  const iconLoc = page.locator('svg[aria-label="Like"]').first();
  if (!(await iconLoc.isVisible().catch(() => false))) return false;
  const btn = iconLoc.locator('xpath=ancestor::*[@role="button" or self::button][1]');
  await btn.click({ timeout: 3000 }).catch(() => {});
  job.likesDone += 1;
  emitLog('info', `${job.username}: Liked IG post/reel (${job.likesDone}/${job.config.maxLikesPerSession})`, job.accountId);
  return true;
}

async function tryInstagramSave(page, job) {
  if (await hasInstagramLoginWall(page)) return false;
  const iconLoc = page.locator('svg[aria-label="Save"]').first();
  if (!(await iconLoc.isVisible().catch(() => false))) return false;
  const btn = iconLoc.locator('xpath=ancestor::*[@role="button" or self::button][1]');
  await btn.click({ timeout: 3000 }).catch(() => {});
  job.savesDone += 1;
  emitLog('info', `${job.username}: Saved IG post/reel (${job.savesDone}/${job.config.maxSavesPerSession})`, job.accountId);
  return true;
}

async function runInstagramTagSearch(page, job, keywords) {
  const count = Math.min(job.config.searchKeywordCount, keywords.length);
  if (count <= 0) return;

  const selected = shuffle(keywords).slice(0, count);
  job.phase = 'niche_search';
  emitEvent('warmer_updated', {});

  for (const kw of selected) {
    if (job.stopRequested || page.isClosed() || Date.now() >= job.targetEndAt) break;
    const tag = kw.replace(/^#/, '').replace(/\s+/g, '');
    if (!tag) continue;

    emitLog('info', `${job.username}: Browsing IG tag #${tag}`, job.accountId);
    await page
      .goto(`https://www.instagram.com/explore/tags/${encodeURIComponent(tag)}/`, {
        waitUntil: 'domcontentloaded',
        timeout: 45000,
      })
      .catch(() => {});
    if (!(await sleepCancellable(randInt(2500, 4200), job))) break;

    if (await detectInstagramChallenge(page)) {
      handleCaptchaTriggered(job);
      break;
    }

    job.keywordsSearched += 1;
    await page.mouse.wheel(0, randInt(300, 600)).catch(() => {});
    if (!(await sleepCancellable(randInt(1000, 2000), job))) break;

    const firstPost = page.locator('a[href*="/reel/"], a[href*="/p/"]').first();
    if (!(await firstPost.isVisible().catch(() => false))) {
      emitLog('warn', `${job.username}: No posts found for #${tag}, continuing to Reels`, job.accountId);
      continue;
    }

    await firstPost.click({ timeout: 5000 }).catch(() => {});
    if (!(await sleepCancellable(randInt(1500, 2500), job))) break;

    const itemsToWatch = randInt(2, 3);
    for (let i = 0; i < itemsToWatch; i += 1) {
      if (job.stopRequested || page.isClosed() || Date.now() >= job.targetEndAt) break;
      if (await detectInstagramChallenge(page)) {
        handleCaptchaTriggered(job);
        return;
      }

      const ok = await watchCurrentVideo(page, job, job.config);
      if (!ok) break;
      job.videosWatched += 1;
      emitEvent('warmer_updated', {});

      if (i < itemsToWatch - 1) {
        await page.keyboard.press('ArrowRight').catch(() => {});
        if (!(await sleepCancellable(randInt(1000, 2000), job))) break;
      }
    }
  }
}

async function runInstagramReelsLoop(page, job) {
  job.phase = 'fyp_loop';
  emitEvent('warmer_updated', {});

  while (Date.now() < job.targetEndAt && !job.stopRequested && !page.isClosed()) {
    if (!page.url().includes('/reels')) {
      await page
        .goto('https://www.instagram.com/reels/', { waitUntil: 'domcontentloaded', timeout: 45000 })
        .catch(() => {});
      if (!(await sleepCancellable(randInt(2500, 4000), job))) break;
    }

    if (await detectInstagramChallenge(page)) {
      handleCaptchaTriggered(job);
      break;
    }

    const watched = await watchCurrentVideo(page, job, job.config);
    if (!watched) break;

    if (await detectInstagramChallenge(page)) {
      handleCaptchaTriggered(job);
      break;
    }

    if (job.likesDone < job.config.maxLikesPerSession && Math.random() * 100 < job.config.likeChance) {
      await tryInstagramLike(page, job);
    }

    if (job.savesDone < job.config.maxSavesPerSession && Math.random() * 100 < job.config.saveChance) {
      await tryInstagramSave(page, job);
    }

    job.videosWatched += 1;
    emitEvent('warmer_updated', {});

    await advanceVideo(page);
    if (!(await sleepCancellable(randInt(1000, 2300), job))) break;
  }
}

async function runWarmSession(job) {
  const account = getAccount(job.accountId);
  if (!account) {
    activeJobs.delete(job.accountId);
    drainQueue();
    return;
  }

  const portfolio = getPortfolio(account.portfolioId);
  const keywords = resolveKeywords(account, portfolio);
  const previousStatus = account.status === 'warming' ? 'new' : account.status;

  const platform = account.platform === 'instagram' ? 'instagram' : 'tiktok';

  updateAccount(account.id, {
    status: 'warming',
    lastActiveAt: new Date().toISOString(),
  });
  emitLog('info', `Started ${platform} warming "${account.username}" for ${job.config.sessionMinutes} min`, account.id);
  emitEvent('warmer_updated', {});

  try {
    const launched = await launchBrowser(account, { navigate: false });
    const page = launched.page;
    job.page = page;

    page.on('close', () => {
      if (!job.stopRequested && job.reason !== 'captcha') {
        job.reason = 'browser_closed';
        job.stopRequested = true;
      }
    });

    if (platform === 'instagram') {
      if (keywords.length > 0 && job.config.searchKeywordCount > 0) {
        await runInstagramTagSearch(page, job, keywords);
      }
      if (!job.stopRequested && job.reason !== 'captcha' && Date.now() < job.targetEndAt) {
        await runInstagramReelsLoop(page, job);
      }
    } else {
      if (keywords.length > 0 && job.config.searchKeywordCount > 0) {
        await runNicheSearchPhase(page, job, keywords);
      }
      if (!job.stopRequested && job.reason !== 'captcha' && Date.now() < job.targetEndAt) {
        await runFypLoop(page, job);
      }
    }

    if (!job.reason) {
      job.reason = job.stopRequested ? 'stopped' : 'completed';
    }
  } catch (err) {
    job.reason = 'error';
    emitLog('error', `Warmer error (${account.username}): ${err.message}`, account.id);
  } finally {
    job.phase = 'finishing';
    const elapsedMs = Date.now() - job.startedMs;
    let addedMinutes = Math.floor(elapsedMs / 60000);
    if (addedMinutes === 0 && job.videosWatched >= 1 && elapsedMs >= 30000) {
      addedMinutes = 1;
    }

    const latestAccount = getAccount(account.id);
    if (latestAccount) {
      const newWarmMinutes = Number(latestAccount.warmMinutes || 0) + addedMinutes;
      const patch = {
        warmMinutes: newWarmMinutes,
        lastActiveAt: new Date().toISOString(),
      };

      if (job.reason !== 'captcha' && latestAccount.status !== 'captcha') {
        patch.status = newWarmMinutes >= job.config.readyThresholdMinutes ? 'ready' : previousStatus;
      }

      updateAccount(account.id, patch);
    }

    if (job.config.closeBrowserOnFinish && job.reason !== 'captcha') {
      await closeBrowser(account.id).catch(() => {});
    }

    activeJobs.delete(account.id);
    emitLog(
      job.reason === 'captcha' ? 'warn' : 'info',
      `Finished warming "${account.username}" (${job.reason}): ${job.videosWatched} videos, +${addedMinutes} min`,
      account.id
    );
    emitEvent('warmer_finished', {
      accountId: account.id,
      username: account.username,
      reason: job.reason,
      videosWatched: job.videosWatched,
      addedMinutes,
    });
    emitEvent('warmer_updated', {});
    drainQueue();
  }
}

function createJob(account, overrideConfig) {
  const baseConfig = getWarmerConfig();
  const config = clampWarmerConfig({ ...baseConfig, ...(overrideConfig || {}) });
  const now = Date.now();
  return {
    accountId: account.id,
    username: account.username,
    config,
    phase: 'launching',
    videosWatched: 0,
    likesDone: 0,
    savesDone: 0,
    keywordsSearched: 0,
    startedMs: now,
    startedAt: new Date(now).toISOString(),
    targetEndAt: now + config.sessionMinutes * 60000,
    stopRequested: false,
    reason: null,
    page: null,
  };
}

function drainQueue() {
  const globalConfig = getWarmerConfig();
  while (activeJobs.size < globalConfig.maxConcurrent && queuedJobs.length > 0) {
    const next = queuedJobs.shift();
    if (!next || activeJobs.has(next.accountId)) continue;
    const account = getAccount(next.accountId);
    if (!account || account.status === 'disabled') continue;

    const job = createJob(account, next.overrideConfig);
    activeJobs.set(account.id, job);
    runWarmSession(job);
  }
}

export function startWarmer(accountIds = [], overrideConfig = null) {
  const ids = Array.isArray(accountIds) ? accountIds : [accountIds];
  const globalConfig = getWarmerConfig();
  const started = [];
  const queued = [];
  const skipped = [];

  for (const rawId of ids) {
    const id = String(rawId || '').trim();
    if (!id) continue;
    const account = getAccount(id);
    if (!account || account.status === 'disabled') {
      skipped.push(id);
      continue;
    }
    if (activeJobs.has(id) || queuedJobs.some((q) => q.accountId === id)) {
      skipped.push(id);
      continue;
    }

    if (activeJobs.size < globalConfig.maxConcurrent) {
      const job = createJob(account, overrideConfig);
      activeJobs.set(id, job);
      started.push(id);
      runWarmSession(job);
    } else {
      queuedJobs.push({ accountId: id, overrideConfig });
      queued.push(id);
      emitLog('info', `Queued "${account.username}" for warming`, id);
    }
  }

  emitEvent('warmer_updated', {});
  return { started, queued, skipped };
}

export function stopWarmer(accountId) {
  const id = String(accountId || '').trim();
  if (!id) return false;

  const qIdx = queuedJobs.findIndex((q) => q.accountId === id);
  if (qIdx !== -1) {
    queuedJobs.splice(qIdx, 1);
    emitLog('info', `Removed queued warming job`, id);
    emitEvent('warmer_updated', {});
    return true;
  }

  const job = activeJobs.get(id);
  if (!job) return false;
  job.stopRequested = true;
  if (!job.reason) job.reason = 'stopped';
  emitLog('info', `Stopping warmer for "${job.username}"…`, id);
  emitEvent('warmer_updated', {});
  return true;
}

export function stopAllWarmers() {
  const removedQueued = queuedJobs.length;
  queuedJobs.length = 0;

  let stoppedActive = 0;
  for (const job of activeJobs.values()) {
    job.stopRequested = true;
    if (!job.reason) job.reason = 'stopped';
    stoppedActive += 1;
  }

  if (removedQueued || stoppedActive) {
    emitLog('info', `Stop requested for ${stoppedActive} active and ${removedQueued} queued warmer job(s)`);
    emitEvent('warmer_updated', {});
  }
  return { stoppedActive, removedQueued };
}

export function isAccountWarming(accountId) {
  return activeJobs.has(accountId);
}

export function getAccountWarmerState(accountId) {
  if (activeJobs.has(accountId)) return 'running';
  if (queuedJobs.some((q) => q.accountId === accountId)) return 'queued';
  return null;
}

export function getWarmerStatus() {
  const active = Array.from(activeJobs.values()).map((job) => ({
    accountId: job.accountId,
    username: job.username,
    phase: job.phase,
    videosWatched: job.videosWatched,
    likesDone: job.likesDone,
    savesDone: job.savesDone,
    keywordsSearched: job.keywordsSearched,
    startedAt: job.startedAt,
    targetEndAt: new Date(job.targetEndAt).toISOString(),
    stopRequested: job.stopRequested,
  }));

  const queued = queuedJobs.map((item, idx) => {
    const acc = getAccount(item.accountId);
    return {
      position: idx + 1,
      accountId: item.accountId,
      username: acc ? acc.username : item.accountId,
    };
  });

  return {
    config: getWarmerConfig(),
    active,
    queued,
  };
}
