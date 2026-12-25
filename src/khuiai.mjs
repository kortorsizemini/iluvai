import fs from 'node:fs';
import path from 'node:path';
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

const API_BASE = 'https://be.khuiai.com/api/v1';
const WEB_BASE = 'https://www.khuiai.com';
const HEADERS = {
  'User-Agent': USER_AGENT,
  Origin: WEB_BASE,
  Referer: `${WEB_BASE}/th`,
  Accept: 'application/json',
};

async function fetchMetadataIfNeeded(outDir, reset) {
  const targets = [
    {
      file: path.join(outDir, 'featured.json'),
      url: `${API_BASE}/characters/featured-nonlogin?locale=th`,
      label: 'khuiai:featured',
    },
    {
      file: path.join(outDir, 'random_today.json'),
      url: `${API_BASE}/characters/random-today?locale=th&limit=60`,
      label: 'khuiai:random_today',
    },
    {
      file: path.join(outDir, 'marketing_assets.json'),
      url: `${WEB_BASE}/api/marketing-assets/active?locale=th`,
      label: 'khuiai:marketing_assets',
    },
  ];

  for (const t of targets) {
    if (!reset && fs.existsSync(t.file)) continue;
    try {
      const { json } = await fetchJsonWithRetry(t.url, { headers: HEADERS }, { label: t.label, timeoutMs: 30000 });
      saveJsonAtomic(t.file, json);
    } catch (err) {
      console.warn(`[khuiai] metadata ${t.label} failed: ${err.message}`);
    }
  }
}

export async function crawlKhuiai(options = {}) {
  const {
    outDir,
    maxPages = 0,
    allLanguages = false,
    includeCreators = false,
    concurrency = 4,
    reset = false,
  } = options;

  ensureDir(outDir);
  const startTime = Date.now();
  const statePath = path.join(outDir, 'state.json');
  const charsPath = path.join(outDir, 'characters.jsonl');
  const creatorsPath = path.join(outDir, 'creators.jsonl');

  if (reset) {
    for (const f of [statePath, charsPath, creatorsPath]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }

  await fetchMetadataIfNeeded(outDir, reset);

  const state = loadJson(statePath, {
    nextPage: 1,
    pagesFetched: 0,
    completed: false,
    allLanguages,
    creatorsState: {
      nextPage: 1,
      pagesFetched: 0,
      completed: false,
    },
  });

  if (!state.creatorsState) {
    state.creatorsState = { nextPage: 1, pagesFetched: 0, completed: false };
  }

  const seenIds = await loadExistingIds(charsPath, (obj) => obj?._id ?? obj?.id);
  let pagesFetchedThisRun = 0;
  let newThisRun = 0;

  console.log(
    `[khuiai] start | nextPage=${state.nextPage} existing=${seenIds.size} completed=${state.completed} allLanguages=${allLanguages} concurrency=${concurrency} maxPages=${maxPages || 'ALL'}`
  );

  while (!state.completed) {
    if (maxPages > 0 && pagesFetchedThisRun >= maxPages) break;

    const remaining = maxPages > 0 ? maxPages - pagesFetchedThisRun : concurrency;
    const batchSize = Math.max(1, Math.min(concurrency, remaining));
    const pages = Array.from({ length: batchSize }, (_, i) => state.nextPage + i);

    const results = await Promise.all(
      pages.map(async (page) => {
        const params = new URLSearchParams({
          page: String(page),
          limit: '100',
          locale: 'th',
        });
        if (!allLanguages) params.set('baseLanguage', 'th');
        const url = `${API_BASE}/characters?${params.toString()}`;
        const { json } = await fetchJsonWithRetry(
          url,
          { headers: HEADERS },
          { label: `khuiai:characters:p${page}`, timeoutMs: 90000, maxAttempts: 8, baseBackoffMs: 3000 }
        );
        return { page, json };
      })
    );

    results.sort((a, b) => a.page - b.page);

    let batchNew = 0;
    let shouldStop = false;
    let lastPageProcessed = state.nextPage - 1;

    for (const { page, json } of results) {
      const items = Array.isArray(json?.data) ? json.data : [];
      const toWrite = [];
      for (const item of items) {
        const id = item?._id ?? item?.id;
        if (!id) continue;
        const sid = String(id);
        if (seenIds.has(sid)) continue;
        seenIds.add(sid);
        toWrite.push(item);
      }
      if (toWrite.length > 0) {
        appendJsonl(charsPath, toWrite);
        batchNew += toWrite.length;
        newThisRun += toWrite.length;
      }

      lastPageProcessed = page;
      pagesFetchedThisRun++;
      state.pagesFetched++;

      if (items.length === 0 || json?.hasMore === false) {
        shouldStop = true;
        state.completed = true;
        break;
      }
    }

    state.nextPage = lastPageProcessed + 1;
    state.updatedAt = new Date().toISOString();
    saveJsonAtomic(statePath, state);

    console.log(
      `[khuiai] page ${lastPageProcessed} | +${batchNew} new (total ${seenIds.size}) | ${formatDuration(Date.now() - startTime)}`
    );

    if (shouldStop) break;
    await sleep(300);
  }

  let creatorsCount = 0;
  if (includeCreators && !state.creatorsState.completed) {
    const seenCreators = await loadExistingIds(creatorsPath, (obj) => obj?.userId ?? obj?._id ?? obj?.username);
    let cPagesThisRun = 0;
    console.log(`[khuiai] creators start | nextPage=${state.creatorsState.nextPage} existing=${seenCreators.size}`);

    while (!state.creatorsState.completed) {
      if (maxPages > 0 && cPagesThisRun >= maxPages) break;

      const remaining = maxPages > 0 ? maxPages - cPagesThisRun : concurrency;
      const batchSize = Math.max(1, Math.min(concurrency, remaining));
      const pages = Array.from({ length: batchSize }, (_, i) => state.creatorsState.nextPage + i);

      const results = await Promise.all(
        pages.map(async (page) => {
          const url = `${API_BASE}/creators?page=${page}&limit=100`;
          const { json } = await fetchJsonWithRetry(
            url,
            { headers: HEADERS },
            { label: `khuiai:creators:p${page}`, timeoutMs: 60000, maxAttempts: 6, baseBackoffMs: 2000 }
          );
          return { page, json };
        })
      );

      results.sort((a, b) => a.page - b.page);

      let batchNew = 0;
      let lastPageProcessed = state.creatorsState.nextPage - 1;
      for (const { page, json } of results) {
        const creators = Array.isArray(json?.data?.creators) ? json.data.creators : [];
        const toWrite = [];
        for (const c of creators) {
          const id = c?.userId ?? c?._id ?? c?.username;
          if (!id) continue;
          const sid = String(id);
          if (seenCreators.has(sid)) continue;
          seenCreators.add(sid);
          toWrite.push(c);
        }
        if (toWrite.length > 0) {
          appendJsonl(creatorsPath, toWrite);
          batchNew += toWrite.length;
        }
        lastPageProcessed = page;
        cPagesThisRun++;
        state.creatorsState.pagesFetched++;

        if (creators.length === 0 || json?.data?.pagination?.hasNextPage === false) {
          state.creatorsState.completed = true;
          break;
        }
      }

      state.creatorsState.nextPage = lastPageProcessed + 1;
      state.updatedAt = new Date().toISOString();
      saveJsonAtomic(statePath, state);

      console.log(
        `[khuiai:creators] page ${lastPageProcessed} | +${batchNew} new (total ${seenCreators.size}) | ${formatDuration(Date.now() - startTime)}`
      );
    }
    creatorsCount = seenCreators.size;
  }

  console.log(
    `[khuiai] done | completed=${state.completed} pagesFetchedThisRun=${pagesFetchedThisRun} newThisRun=${newThisRun} total=${seenIds.size} elapsed=${formatDuration(Date.now() - startTime)}`
  );

  return {
    site: 'khuiai',
    file: charsPath,
    total: seenIds.size,
    newThisRun,
    pagesFetched: state.pagesFetched,
    completed: state.completed,
    creatorsCount,
    elapsedMs: Date.now() - startTime,
  };
}
