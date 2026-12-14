import net from 'node:net';

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'socks5:', 'socks4:']);

function isValidPort(portStr) {
  const port = Number(portStr);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function parseUrlProxy(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error(`Invalid proxy URL: ${input}`);
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new Error(`Unsupported proxy protocol: ${url.protocol}`);
  }
  if (!url.hostname || !url.port || !isValidPort(url.port)) {
    throw new Error(`Proxy URL must include a valid host and port: ${input}`);
  }
  const result = {
    server: `${url.protocol}//${url.hostname}:${url.port}`,
  };
  if (url.username) {
    result.username = decodeURIComponent(url.username);
  }
  if (url.password) {
    result.password = decodeURIComponent(url.password);
  }
  return result;
}

function parseColonProxy(input) {
  const parts = input.split(':');
  if (parts.length < 2) {
    throw new Error(`Invalid proxy format: ${input}`);
  }
  const [host, port, username, ...rest] = parts;
  if (!host || !isValidPort(port)) {
    throw new Error(`Invalid proxy host or port: ${input}`);
  }
  const result = {
    server: `http://${host}:${port}`,
  };
  if (parts.length >= 4) {
    if (username) result.username = username;
    const password = rest.join(':');
    if (password) result.password = password;
  } else if (parts.length === 3 && username) {
    result.username = username;
  }
  return result;
}

/**
 * Parses a proxy string into Playwright's `{ server, username?, password? }` shape
 * with credentials stripped from `server`.
 */
export function parseProxy(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.includes('://')) {
    return parseUrlProxy(trimmed);
  }
  return parseColonProxy(trimmed);
}

export function maskProxy(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = parseProxy(trimmed);
    const url = new URL(parsed.server);
    if (parsed.username || parsed.password) {
      const user = parsed.username || '';
      const passMask = parsed.password ? '****' : '';
      return `${url.protocol}//${user}${passMask ? `:${passMask}` : ''}@${url.hostname}:${url.port}`;
    }
    return `${url.hostname}:${url.port}`;
  } catch {
    return trimmed;
  }
}

export function testProxyConnection(raw, timeoutMs = 6000) {
  let parsed;
  try {
    parsed = parseProxy(raw);
  } catch (err) {
    return Promise.resolve({ ok: false, latencyMs: null, error: err.message });
  }
  if (!parsed) {
    return Promise.resolve({ ok: false, latencyMs: null, error: 'Proxy string is empty.' });
  }

  const url = new URL(parsed.server);
  const host = url.hostname;
  const port = Number(url.port);
  const startedAt = Date.now();

  return new Promise((resolve) => {
    let settled = false;
    const socket = net.createConnection({ host, port });

    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(outcome);
    };

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => {
      finish({ ok: true, latencyMs: Date.now() - startedAt, error: null });
    });
    socket.on('timeout', () => {
      finish({ ok: false, latencyMs: null, error: `Connection timed out after ${timeoutMs}ms` });
    });
    socket.on('error', (err) => {
      finish({ ok: false, latencyMs: null, error: err.message });
    });
  });
}
