import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  USER_AGENT,
  appendJsonl,
  ensureDir,
  fetchJsonWithRetry,
  formatDuration,
  loadExistingIds,
  loadJson,
  saveJsonAtomic,
  sleep,
} from './common.mjs';

const API_BASE = 'https://api.dokichat.club';
const BASE_HEADERS = {
  'User-Agent': USER_AGENT,
  Accept: 'application/json',
  'Content-Type': 'application/json',
  Platform: 'web-app',
  'App-Version': '1.3.28',
  'App-Language': 'th',
  Origin: 'https://www.dokichat.club',
  Referer: 'https://www.dokichat.club/th',
};

function createSessionManager() {
  let cookieHeader = '';

  function getHeaders() {
    return cookieHeader ? { ...BASE_HEADERS, Cookie: cookieHeader } : { ...BASE_HEADERS };
  }

  async function refreshGuestSession() {
    const res = await fetch(`${API_BASE}/api/go/user/guest-session`, {
      method: 'POST',
      headers: BASE_HEADERS,
      body: '{}',
    });
    if (!res.ok) {
      throw new Error(`Dokichat guest-session failed (HTTP ${res.status})`);
    }
    const setCookies = res.headers.getSetCookie
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie')].filter(Boolean);
    const parsed = setCookies.map((c) => c.split(';')[0]).filter(Boolean).join('; ');
    if (!parsed) {
      throw new Error('Dokichat guest-session returned no Set-Cookie header');
    }
    cookieHeader = parsed;
    return cookieHeader;
  }

  return { getHeaders, refreshGuestSession };
}

function isRateLimited(res, json) {
  return res.status === 429 || json?.code === 429;
}

function isAuthExpired(res, json) {
  return res.status === 401 || json?.code === 401;
}

async function fetchMetadataIfNeeded(outDir, session, reset) {
  const tabsPath = path.join(outDir, 'tabs.json');
  const tagCatalogPath = path.join(outDir, 'tag_catalog.json');

  let tabsJson = !reset ? loadJson(tabsPath, null) : null;
  if (!tabsJson) {
    const { json } = await fetchJsonWithRetry(
      `${API_BASE}/api/app/role/getRecommendTab`,
      { method: 'GET', headers: session.getHeaders(), getHeaders: session.getHeaders },
      {
        label: 'dokichat:tabs',
        baseBackoffMs: 3000,
        isRateLimited,
        isAuthExpired,
        onAuthExpired: session.refreshGuestSession,
      }
    );
    tabsJson = json;
    saveJsonAtomic(tabsPath, tabsJson);
    await sleep(450);
  }

  if (reset || !fs.existsSync(tagCatalogPath)) {
    try {
      const { json } = await fetchJsonWithRetry(
        `${API_BASE}/api/go/role/tag_catalog`,
        { method: 'GET', headers: session.getHeaders(), getHeaders: session.getHeaders },
        {
          label: 'dokichat:tag_catalog',
          baseBackoffMs: 3000,
          isRateLimited,
          isAuthExpired,
          onAuthExpired: session.refreshGuestSession,
        }
      );
      saveJsonAtomic(tagCatalogPath, json);
      await sleep(450);
    } catch (err) {
      console.warn(`[dokichat] metadata tag_catalog failed: ${err.message}`);
    }
  }

  const rawTabs = Array.isArray(tabsJson?.data?.tab_list)
    ? tabsJson.data.tab_list.map((t) => t?.tab_id).filter(Boolean)
    : [];
  const orderedTabs = ['latest', ...rawTabs.filter((id) => id !== 'latest')];
  return [...new Set(orderedTabs)];
}

async function runEnrich(outDir, rolesPath, session, delayMs) {
  const detailPath = path.join(outDir, 'roles_detail.jsonl');
  const seenIds = await loadExistingIds(detailPath, (obj) => obj?.id);
  if (!fs.existsSync(rolesPath)) return { rolesEnriched: seenIds.size };

  console.log(`[dokichat:enrich] start | existing=${seenIds.size}`);
  const startTime = Date.now();
  let scanned = 0;

  const stream = fs.createReadStream(rolesPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let role;
    try {
      role = JSON.parse(line);
    } catch {
      continue;
    }
    const id = role?.id;
    if (!id || seenIds.has(String(id))) continue;

    try {
      const { json } = await fetchJsonWithRetry(
        `${API_BASE}/api/go/role/get_role_info`,
        {
          method: 'POST',
          headers: session.getHeaders(),
          getHeaders: session.getHeaders,
          body: JSON.stringify({ roleId: id }),
        },
        {
          label: `dokichat:role:${id}`,
          timeoutMs: 30000,
          baseBackoffMs: 3000,
          isRateLimited,
          isAuthExpired,
          onAuthExpired: session.refreshGuestSession,
        }
      );
      if (json?.code === 0 && json?.data) {
        appendJsonl(detailPath, [json.data]);
        seenIds.add(String(id));
      }
    } catch (err) {
      console.warn(`[dokichat:enrich] role ${id} failed: ${err.message}`);
    }

    scanned++;
    if (scanned % 25 === 0) {
      console.log(`[dokichat:enrich] enriched ${seenIds.size} | ${formatDuration(Date.now() - startTime)}`);
    }
    await sleep(delayMs);
  }

  return { rolesEnriched: seenIds.size };
}

export async function crawlDokichat(options = {}) {
  const {
    outDir,
    maxPages = 0,
    delayMs = 450,
    enrich = false,
    reset = false,
  } = options;

  ensureDir(outDir);
  const startTime = Date.now();
  const statePath = path.join(outDir, 'state.json');
  const rolesPath = path.join(outDir, 'roles.jsonl');

  if (reset) {
    for (const f of [statePath, rolesPath]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }

  const session = createSessionManager();
  await session.refreshGuestSession();

  const tabOrder = await fetchMetadataIfNeeded(outDir, session, reset);

  const state = loadJson(statePath, {
    completedTabs: [],
    currentTab: tabOrder[0] ?? 'latest',
    currentPage: 1,
    pagesFetched: 0,
    completed: false,
  });

  const completedTabs = new Set(Array.isArray(state.completedTabs) ? state.completedTabs : []);
  const seenIds = await loadExistingIds(rolesPath, (obj) => obj?.id);
  let pagesFetchedThisRun = 0;
  let newThisRun = 0;

  console.log(
    `[dokichat] start | tab=${state.currentTab} page=${state.currentPage} completedTabs=${completedTabs.size}/${tabOrder.length} existing=${seenIds.size} delayMs=${delayMs} maxPages=${maxPages || 'ALL'}`
  );

  for (const tabId of tabOrder) {
    if (completedTabs.has(tabId)) continue;
    if (maxPages > 0 && pagesFetchedThisRun >= maxPages) break;

    if (state.currentTab !== tabId) {
      state.currentTab = tabId;
      state.currentPage = 1;
      console.log(`[dokichat] switching to tab=${tabId}`);
    }

    while (true) {
      if (maxPages > 0 && pagesFetchedThisRun >= maxPages) break;

      const page = state.currentPage;
      const { json } = await fetchJsonWithRetry(
        `${API_BASE}/api/app/role/getRecommendRoleList`,
        {
          method: 'POST',
          headers: session.getHeaders(),
          getHeaders: session.getHeaders,
          body: JSON.stringify({ tab_id: tabId, page, page_size: 20 }),
        },
        {
          label: `dokichat:${tabId}:p${page}`,
          timeoutMs: 45000,
          maxAttempts: 8,
          baseBackoffMs: 3000,
          maxBackoffMs: 30000,
          isRateLimited,
          isAuthExpired,
          onAuthExpired: session.refreshGuestSession,
        }
      );

      if (json?.code !== 0) {
        console.warn(`[dokichat] tab=${tabId} p=${page} unexpected code=${json?.code} msg=${json?.message}`);
        break;
      }

      const data = json?.data ?? {};
      const items = Array.isArray(data.items) ? data.items : [];
      const pageSize = Number(data.pageSize) || 20;
      const total = Number(data.total) || 0;

      const toWrite = [];
      for (const item of items) {
        const id = item?.id;
        if (!id) continue;
        const sid = String(id);
        if (seenIds.has(sid)) continue;
        seenIds.add(sid);
        toWrite.push({ ...item, _source_tab: tabId });
      }

      if (toWrite.length > 0) {
        appendJsonl(rolesPath, toWrite);
        newThisRun += toWrite.length;
      }

      pagesFetchedThisRun++;
      state.pagesFetched++;

      const doneTab = items.length === 0 || (total > 0 && page * pageSize >= total);
      if (doneTab) {
        completedTabs.add(tabId);
        state.completedTabs = [...completedTabs];
        state.currentPage = 1;
        state.updatedAt = new Date().toISOString();
        saveJsonAtomic(statePath, state);
        console.log(
          `[dokichat] tab=${tabId} finished at page ${page} (totalReported=${total}, uniqueTotal=${seenIds.size}) | ${formatDuration(Date.now() - startTime)}`
        );
        await sleep(delayMs);
        break;
      }

      state.currentPage = page + 1;
      state.updatedAt = new Date().toISOString();
      saveJsonAtomic(statePath, state);

      if (pagesFetchedThisRun <= 2 || pagesFetchedThisRun % 10 === 0) {
        console.log(
          `[dokichat] tab=${tabId} page ${page}/${Math.ceil(total / pageSize) || '?'} | +${toWrite.length} new (total ${seenIds.size}) | ${formatDuration(Date.now() - startTime)}`
        );
      }

      await sleep(delayMs);
    }
  }

  state.completed = tabOrder.every((t) => completedTabs.has(t));
  state.completedTabs = [...completedTabs];
  state.updatedAt = new Date().toISOString();
  saveJsonAtomic(statePath, state);

  let enrichStats = null;
  if (enrich) {
    enrichStats = await runEnrich(outDir, rolesPath, session, delayMs);
  }

  console.log(
    `[dokichat] done | completed=${state.completed} completedTabs=${completedTabs.size}/${tabOrder.length} pagesFetchedThisRun=${pagesFetchedThisRun} newThisRun=${newThisRun} total=${seenIds.size} elapsed=${formatDuration(Date.now() - startTime)}`
  );

  return {
    site: 'dokichat',
    file: rolesPath,
    total: seenIds.size,
    newThisRun,
    pagesFetched: state.pagesFetched,
    completedTabs: completedTabs.size,
    totalTabs: tabOrder.length,
    completed: state.completed,
    enrichStats,
    elapsedMs: Date.now() - startTime,
  };
}
