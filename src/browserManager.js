import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { getPaths } from './db.js';
import { parseProxy } from './proxyParser.js';

const activeBrowsers = new Map();
const bus = new EventEmitter();

function detectBrowserChannel() {
  if (process.platform === 'win32') {
    const chromePaths = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    if (chromePaths.some((p) => fs.existsSync(p))) return 'chrome';
    if (fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')) return 'msedge';
  }
  return undefined;
}

export function onEvent(fn) {
  bus.on('event', fn);
  return () => bus.off('event', fn);
}

function emitEvent(type, payload = {}) {
  bus.emit('event', { type, ...payload, timestamp: new Date().toISOString() });
}

export function isBrowserRunning(accountId) {
  return activeBrowsers.has(accountId);
}

export function getRunningAccountIds() {
  return Array.from(activeBrowsers.keys());
}

export function getBrowserContext(accountId) {
  return activeBrowsers.get(accountId)?.context || null;
}

const PLATFORM_URLS = {
  tiktok: 'https://www.tiktok.com',
  instagram: 'https://www.instagram.com',
};

export function getDefaultStartUrl(account) {
  return PLATFORM_URLS[account?.platform] || PLATFORM_URLS.tiktok;
}

export async function launchBrowser(account, { startUrl, navigate = true } = {}) {
  if (!account || !account.id) {
    throw new Error('Valid account is required to launch browser.');
  }
  const targetUrl = startUrl || getDefaultStartUrl(account);

  const existing = activeBrowsers.get(account.id);
  if (existing) {
    const pages = existing.context.pages();
    const targetPage = pages[0] || (await existing.context.newPage());
    await targetPage.bringToFront().catch(() => {});
    if (navigate && targetUrl && targetPage.url() === 'about:blank') {
      targetPage.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    }
    return { alreadyRunning: true, profileDir: existing.profileDir, context: existing.context, page: targetPage };
  }

  const { profilesDir } = getPaths();
  const profileDir = path.join(profilesDir, account.id);
  fs.mkdirSync(profileDir, { recursive: true });

  const parsedProxy = parseProxy(account.proxy);
  const channel = detectBrowserChannel();
  const context = await chromium.launchPersistentContext(profileDir, {
    channel,
    headless: false,
    viewport: null,
    proxy: parsedProxy || undefined,
    args: ['--start-maximized'],
    ignoreDefaultArgs: ['--enable-automation', '--no-sandbox'],
    locale: 'en-US',
  });

  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });

  activeBrowsers.set(account.id, {
    context,
    profileDir,
    launchedAt: new Date().toISOString(),
  });

  context.on('close', () => {
    if (activeBrowsers.get(account.id)?.context === context) {
      activeBrowsers.delete(account.id);
      emitEvent('browser_closed', { accountId: account.id, username: account.username });
    }
  });

  emitEvent('browser_opened', { accountId: account.id, username: account.username });

  const page = context.pages()[0] || (await context.newPage());
  if (navigate && targetUrl) {
    page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch((err) => {
      if (activeBrowsers.has(account.id)) {
        emitEvent('browser_nav_error', {
          accountId: account.id,
          username: account.username,
          error: err.message,
        });
      }
    });
  }

  return { alreadyRunning: false, profileDir, context, page };
}

export async function closeBrowser(accountId) {
  const entry = activeBrowsers.get(accountId);
  if (!entry) {
    return false;
  }
  activeBrowsers.delete(accountId);
  await entry.context.close().catch(() => {});
  emitEvent('browser_closed', { accountId });
  return true;
}

export async function closeAllBrowsers() {
  const ids = Array.from(activeBrowsers.keys());
  await Promise.all(ids.map((id) => closeBrowser(id)));
}
