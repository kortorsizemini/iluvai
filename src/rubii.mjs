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

const API_BASE = 'https://rubii.ai/api';
const HEADERS = {
  'User-Agent': USER_AGENT,
  Accept: 'application/json',
  'Accept-Language': 'th',
  Origin: 'https://rubii.ai',
  Referer: 'https://rubii.ai/th/explore',
};

async function fetchMetadataIfNeeded(outDir, reset) {
  const targets = [
    {
      file: path.join(outDir, 'tags.json'),
      url: `${API_BASE}/v2/tag/home?num=300`,
      label: 'rubii:tags',
    },
    {
      file: path.join(outDir, 'mainpage_tags.json'),
      url: `${API_BASE}/tag/mainpage`,
      label: 'rubii:mainpage_tags',
    },
  ];

  for (const t of targets) {
    if (!reset && fs.existsSync(t.file)) continue;
    try {
      const { json } = await fetchJsonWithRetry(t.url, { headers: HEADERS }, { label: t.label, timeoutMs: 30000 });
      saveJsonAtomic(t.file, json);
    } catch (err) {
      console.warn(`[rubii] metadata ${t.label} failed: ${err.message}`);
    }
  }
}

async function runEnrich(outDir, momentsPath, delayMs) {
  const momentsDetailPath = path.join(outDir, 'moments_detail.jsonl');
  const charsDetailPath = path.join(outDir, 'characters_detail.jsonl');

  const seenMoments = await loadExistingIds(momentsDetailPath, (obj) => obj?._id ?? obj?.id);
  const seenChars = await loadExistingIds(charsDetailPath, (obj) => obj?._id ?? obj?.id);

  if (!fs.existsSync(momentsPath)) return { momentsEnriched: seenMoments.size, charsEnriched: seenChars.size };

  console.log(`[rubii:enrich] start | existingMoments=${seenMoments.size} existingChars=${seenChars.size}`);
  const startTime = Date.now();
  let processed = 0;

  const stream = fs.createReadStream(momentsPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let moment;
    try {
      moment = JSON.parse(line);
    } catch {
      continue;
    }
    const mid = moment?._id;
    const cid = moment?.character_id;

    if (mid && !seenMoments.has(String(mid))) {
      try {
        const { json } = await fetchJsonWithRetry(
          `${API_BASE}/v2/moment/${encodeURIComponent(mid)}`,
          { headers: HEADERS },
          { label: `rubii:moment:${mid}`, timeoutMs: 30000, maxAttempts: 4 }
        );
        if (json?.data) {
          appendJsonl(momentsDetailPath, [json.data]);
          seenMoments.add(String(mid));
        }
      } catch (err) {
        console.warn(`[rubii:enrich] moment ${mid} failed: ${err.message}`);
      }
      await sleep(delayMs);
    }

    if (cid && !seenChars.has(String(cid))) {
      try {
        const { json } = await fetchJsonWithRetry(
          `${API_BASE}/v2/character/${encodeURIComponent(cid)}`,
          { headers: HEADERS },
          { label: `rubii:char:${cid}`, timeoutMs: 30000, maxAttempts: 4 }
        );
        if (json?.data) {
          appendJsonl(charsDetailPath, [json.data]);
          seenChars.add(String(cid));
        }
      } catch (err) {
        console.warn(`[rubii:enrich] character ${cid} failed: ${err.message}`);
      }
      await sleep(delayMs);
    }

    processed++;
    if (processed % 25 === 0) {
      console.log(
        `[rubii:enrich] scanned ${processed} | moments=${seenMoments.size} chars=${seenChars.size} | ${formatDuration(Date.now() - startTime)}`
      );
    }
  }

  return { momentsEnriched: seenMoments.size, charsEnriched: seenChars.size };
}

export async function crawlRubii(options = {}) {
  const {
    outDir,
    maxPages = 0,
    delayMs = 150,
    enrich = false,
    reset = false,
  } = options;

  ensureDir(outDir);
  const startTime = Date.now();
  const statePath = path.join(outDir, 'state.json');
  const momentsPath = path.join(outDir, 'moments.jsonl');

  if (reset) {
    for (const f of [statePath, momentsPath]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }

  await fetchMetadataIfNeeded(outDir, reset);

  const state = loadJson(statePath, {
    cursor: null,
    pagesFetched: 0,
    completed: false,
    seenCursors: [],
  });

  const seenCursors = new Set(Array.isArray(state.seenCursors) ? state.seenCursors : []);
  const seenIds = await loadExistingIds(momentsPath, (obj) => obj?._id ?? obj?.id);
  let pagesFetchedThisRun = 0;
  let newThisRun = 0;

  console.log(
    `[rubii] start | cursor=${state.cursor ? 'resume' : 'none'} existing=${seenIds.size} completed=${state.completed} delayMs=${delayMs} maxPages=${maxPages || 'ALL'}`
  );

  while (!state.completed) {
    if (maxPages > 0 && pagesFetchedThisRun >= maxPages) break;

    const params = new URLSearchParams({
      limit: '20',
      strategy: 'newest',
      rec_version: '2',
    });
    if (state.cursor) params.set('cursor', state.cursor);
    const url = `${API_BASE}/v2/moment/recommend?${params.toString()}`;

    const { json } = await fetchJsonWithRetry(
      url,
      { headers: HEADERS },
      { label: `rubii:recommend:p${state.pagesFetched + 1}`, timeoutMs: 45000, maxAttempts: 6, baseBackoffMs: 1500 }
    );

    const data = json?.data ?? {};
    const items = Array.isArray(data.moments) ? data.moments : [];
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
      appendJsonl(momentsPath, toWrite);
      newThisRun += toWrite.length;
    }

    pagesFetchedThisRun++;
    state.pagesFetched++;

    const nextCursor = data.next_cursor ?? null;
    const hasMore = Boolean(data.has_more);

    if (!hasMore || !nextCursor || items.length === 0 || seenCursors.has(nextCursor)) {
      state.completed = true;
    } else {
      seenCursors.add(nextCursor);
      state.cursor = nextCursor;
    }

    // Keep bounded recent cursor history in state.json to prevent unbounded growth while guarding loops.
    state.seenCursors = [...seenCursors].slice(-2000);
    state.updatedAt = new Date().toISOString();
    saveJsonAtomic(statePath, state);

    if (pagesFetchedThisRun <= 2 || pagesFetchedThisRun % 10 === 0 || state.completed) {
      console.log(
        `[rubii] page ${state.pagesFetched} | +${toWrite.length} new (total ${seenIds.size}) | hasMore=${hasMore} | ${formatDuration(Date.now() - startTime)}`
      );
    }

    if (!state.completed) {
      await sleep(delayMs);
    }
  }

  let enrichStats = null;
  if (enrich) {
    enrichStats = await runEnrich(outDir, momentsPath, delayMs);
  }

  console.log(
    `[rubii] done | completed=${state.completed} pagesFetchedThisRun=${pagesFetchedThisRun} newThisRun=${newThisRun} total=${seenIds.size} elapsed=${formatDuration(Date.now() - startTime)}`
  );

  return {
    site: 'rubii',
    file: momentsPath,
    total: seenIds.size,
    newThisRun,
    pagesFetched: state.pagesFetched,
    completed: state.completed,
    enrichStats,
    elapsedMs: Date.now() - startTime,
  };
}
