import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  normalizeDokichat,
  normalizeKhuiai,
  normalizeRubii,
} from '../handoff/types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const OUT_PATH = path.join(ROOT, 'handoff', 'sample_data.json');

async function readFirstNJsonl(filePath, n = 5) {
  const items = [];
  if (!fs.existsSync(filePath)) return items;
  const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    try {
      items.push(JSON.parse(line));
      if (items.length >= n) {
        rl.close();
        stream.destroy();
        break;
      }
    } catch {
      // skip malformed line
    }
  }
  return items;
}

async function countJsonlLines(filePath) {
  if (!fs.existsSync(filePath)) return 0;
  let count = 0;
  const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    if (line.trim()) count++;
  }
  return count;
}

function readJsonSafe(filePath) {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : null;
  } catch {
    return null;
  }
}

function fileSizeMB(filePath) {
  if (!fs.existsSync(filePath)) return 0;
  return +(fs.statSync(filePath).size / (1024 * 1024)).toFixed(2);
}

function assertNormalized(item) {
  if (!item.uid || typeof item.uid !== 'string') throw new Error(`Missing uid on ${JSON.stringify(item)}`);
  if (!item.name || typeof item.name !== 'string') throw new Error(`Missing name on ${item.uid}`);
  if (typeof item.coverUrl !== 'string') throw new Error(`Invalid coverUrl on ${item.uid}`);
  if (!item.webUrl || !item.webUrl.startsWith('https://')) throw new Error(`Invalid webUrl on ${item.uid}`);
  if (!Number.isFinite(item.chatCount)) throw new Error(`Invalid chatCount on ${item.uid}`);
  if (!Number.isFinite(item.likeCount)) throw new Error(`Invalid likeCount on ${item.uid}`);
  if (!Number.isFinite(item.messageCount)) throw new Error(`Invalid messageCount on ${item.uid}`);
}

async function main() {
  const khuiaiFile = path.join(DATA_DIR, 'khuiai', 'characters.jsonl');
  const rubiiFile = path.join(DATA_DIR, 'rubii', 'moments.jsonl');
  const dokiFile = path.join(DATA_DIR, 'dokichat', 'roles.jsonl');

  const [kRaw, rRaw, dRaw] = await Promise.all([
    readFirstNJsonl(khuiaiFile, 3),
    readFirstNJsonl(rubiiFile, 3),
    readFirstNJsonl(dokiFile, 3),
  ]);

  if (kRaw.length === 0 || rRaw.length === 0 || dRaw.length === 0) {
    throw new Error(`Missing sample data: khuiai=${kRaw.length}, rubii=${rRaw.length}, dokichat=${dRaw.length}`);
  }

  const normalized = [
    ...kRaw.map(normalizeKhuiai),
    ...rRaw.map(normalizeRubii),
    ...dRaw.map(normalizeDokichat),
  ];

  for (const item of normalized) {
    assertNormalized(item);
  }

  const [kCount, rCount, dCount] = await Promise.all([
    countJsonlLines(khuiaiFile),
    countJsonlLines(rubiiFile),
    countJsonlLines(dokiFile),
  ]);

  const kState = readJsonSafe(path.join(DATA_DIR, 'khuiai', 'state.json'));
  const rState = readJsonSafe(path.join(DATA_DIR, 'rubii', 'state.json'));
  const dState = readJsonSafe(path.join(DATA_DIR, 'dokichat', 'state.json'));

  const rubiiTags = readJsonSafe(path.join(DATA_DIR, 'rubii', 'tags.json'));
  const dokiTabs = readJsonSafe(path.join(DATA_DIR, 'dokichat', 'tabs.json'));
  const dokiTagCatalog = readJsonSafe(path.join(DATA_DIR, 'dokichat', 'tag_catalog.json'));

  const sanitizeRubiiState = rState
    ? { ...rState, seenCursorsCount: Array.isArray(rState.seenCursors) ? rState.seenCursors.length : 0, seenCursors: undefined }
    : null;

  const payload = {
    generatedAt: new Date().toISOString(),
    stats: {
      khuiai: {
        file: khuiaiFile,
        recordCount: kCount,
        sizeMB: fileSizeMB(khuiaiFile),
        state: kState,
      },
      rubii: {
        file: rubiiFile,
        recordCount: rCount,
        sizeMB: fileSizeMB(rubiiFile),
        state: sanitizeRubiiState,
      },
      dokichat: {
        file: dokiFile,
        recordCount: dCount,
        sizeMB: fileSizeMB(dokiFile),
        state: dState,
      },
    },
    metadataSamples: {
      rubiiTop20Tags: Array.isArray(rubiiTags?.data?.flat) ? rubiiTags.data.flat.slice(0, 20) : [],
      rubiiTagCategories: Array.isArray(rubiiTags?.data?.categories)
        ? rubiiTags.data.categories.map((c) => ({ key: c.key, count: c.tags?.length ?? 0 }))
        : [],
      dokichatTabs: Array.isArray(dokiTabs?.data?.tab_list) ? dokiTabs.data.tab_list : [],
      dokichatTagCategories: Array.isArray(dokiTagCatalog?.data?.categories)
        ? dokiTagCatalog.data.categories.map((c) => ({
            id: c.id,
            name: c.name,
            count: c.tags?.length ?? 0,
            sampleTags: (c.tags ?? []).slice(0, 5),
          }))
        : [],
    },
    normalizedSamples: normalized,
    rawSamples: {
      khuiai: kRaw.slice(0, 2),
      rubii: rRaw.slice(0, 2),
      dokichat: dRaw.slice(0, 2),
    },
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const tmpPath = `${OUT_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
  fs.renameSync(tmpPath, OUT_PATH);

  const outKB = (fs.statSync(OUT_PATH).size / 1024).toFixed(1);
  console.log(`OK: wrote ${OUT_PATH} (${outKB} KB) | normalized=${normalized.length}`);
  console.log(`LIVE STATS: khuiai=${kCount} (${payload.stats.khuiai.sizeMB} MB), rubii=${rCount} (${payload.stats.rubii.sizeMB} MB), dokichat=${dCount} (${payload.stats.dokichat.sizeMB} MB)`);
  console.log('STATES:', JSON.stringify({ khuiai: kState, rubii: sanitizeRubiiState, dokichat: dState }));
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
