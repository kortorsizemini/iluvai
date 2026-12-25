import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function sleep(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function loadJson(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function saveJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export async function loadExistingIds(jsonlPath, getId) {
  const ids = new Set();
  if (!fs.existsSync(jsonlPath)) return ids;

  const stream = fs.createReadStream(jsonlPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      const id = getId(obj);
      if (id !== undefined && id !== null && id !== '') {
        ids.add(String(id));
      }
    } catch {
      // Ignore malformed trailing line if a prior run crashed mid-write.
    }
  }
  return ids;
}

export function appendJsonl(jsonlPath, items) {
  if (!items || items.length === 0) return 0;
  ensureDir(path.dirname(jsonlPath));
  const chunk = items.map((item) => JSON.stringify(item)).join('\n') + '\n';
  fs.appendFileSync(jsonlPath, chunk, 'utf8');
  return items.length;
}

export async function countJsonlLines(jsonlPath) {
  if (!fs.existsSync(jsonlPath)) return 0;
  let count = 0;
  const stream = fs.createReadStream(jsonlPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    if (line.trim()) count++;
  }
  return count;
}

export async function fetchJsonWithRetry(url, options = {}, retryCfg = {}) {
  const {
    timeoutMs = 45000,
    maxAttempts = 6,
    baseBackoffMs = 1500,
    maxBackoffMs = 30000,
    isRateLimited = (res) => res.status === 429,
    isAuthExpired = (res) => res.status === 401,
    onAuthExpired = null,
    label = url,
  } = retryCfg;

  let authRefreshes = 0;
  let lastError = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }

      if (onAuthExpired && authRefreshes < 2 && isAuthExpired(res, json)) {
        authRefreshes++;
        console.warn(`[retry] ${label} auth expired (HTTP ${res.status}), refreshing session...`);
        await onAuthExpired();
        // Rebuild headers from options.getHeaders if provided.
        if (typeof options.getHeaders === 'function') {
          options = { ...options, headers: options.getHeaders() };
        }
        attempt--;
        continue;
      }

      if (isRateLimited(res, json)) {
        const wait = Math.min(
          maxBackoffMs,
          baseBackoffMs * Math.pow(2, attempt) + Math.floor(Math.random() * 500)
        );
        lastError = new Error(`Rate limited on ${label} (HTTP ${res.status}, code=${json?.code ?? 'n/a'})`);
        console.warn(`[retry] ${lastError.message}; waiting ${wait}ms (attempt ${attempt + 1}/${maxAttempts})`);
        await sleep(wait);
        continue;
      }

      if (res.status >= 500) {
        const wait = Math.min(
          maxBackoffMs,
          baseBackoffMs * Math.pow(2, attempt) + Math.floor(Math.random() * 500)
        );
        lastError = new Error(`Server error HTTP ${res.status} on ${label}: ${text.slice(0, 160)}`);
        console.warn(`[retry] ${lastError.message}; waiting ${wait}ms (attempt ${attempt + 1}/${maxAttempts})`);
        await sleep(wait);
        continue;
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status} on ${label}: ${text.slice(0, 240)}`);
      }

      if (json === null) {
        const wait = Math.min(
          maxBackoffMs,
          baseBackoffMs * Math.pow(2, attempt) + Math.floor(Math.random() * 500)
        );
        lastError = new Error(`Invalid JSON on ${label}: ${text.slice(0, 160)}`);
        console.warn(`[retry] ${lastError.message}; waiting ${wait}ms (attempt ${attempt + 1}/${maxAttempts})`);
        await sleep(wait);
        continue;
      }

      return { res, json };
    } catch (err) {
      if (err?.message?.startsWith('HTTP 4')) {
        throw err;
      }
      const isAbort = err?.name === 'AbortError';
      lastError = isAbort ? new Error(`Timeout (${timeoutMs}ms) on ${label}`) : err;
      if (attempt < maxAttempts - 1) {
        const wait = Math.min(
          maxBackoffMs,
          baseBackoffMs * Math.pow(2, attempt) + Math.floor(Math.random() * 500)
        );
        console.warn(`[retry] ${lastError.message}; waiting ${wait}ms (attempt ${attempt + 1}/${maxAttempts})`);
        await sleep(wait);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new Error(`Failed after ${maxAttempts} attempts: ${label}`);
}

export function formatDuration(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}h${m % 60}m${s % 60}s`;
  if (m > 0) return `${m}m${s % 60}s`;
  return `${s}s`;
}
