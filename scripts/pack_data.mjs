import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PACKED_DIR = path.join(ROOT, 'data_packed');

const MAX_SHARD_BYTES = 45 * 1024 * 1024; // 45 MB cap (below GitHub 50 MB warning / 100 MB hard limit)
const HARD_ASSERT_BYTES = 50 * 1024 * 1024;
const BATCH_LINES = 250;

const DATASETS = [
  { site: 'khuiai', src: 'data/khuiai/characters.jsonl', baseName: 'characters' },
  { site: 'rubii', src: 'data/rubii/moments.jsonl', baseName: 'moments' },
  { site: 'dokichat', src: 'data/dokichat/roles.jsonl', baseName: 'roles' },
];

function cleanOldShards(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith('.jsonl.gz')) {
      fs.unlinkSync(path.join(dir, name));
    }
  }
}

function formatMB(bytes) {
  return (bytes / (1024 * 1024)).toFixed(2);
}

async function packDataset({ site, src, baseName }) {
  const srcPath = path.join(ROOT, src);
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Source file not found: ${srcPath}`);
  }

  const outDir = path.join(PACKED_DIR, site);
  cleanOldShards(outDir);

  const rawBytes = fs.statSync(srcPath).size;
  const startTime = Date.now();
  const shards = [];

  let partNum = 1;
  let currentBytes = 0;
  let currentRecords = 0;
  let currentHash = null;
  let currentFd = null;
  let currentRelFile = '';
  let totalRecords = 0;
  let totalCompressedBytes = 0;

  function openNewShard() {
    const fileName = `${baseName}.part-${String(partNum).padStart(3, '0')}.jsonl.gz`;
    const fullPath = path.join(outDir, fileName);
    currentRelFile = path.posix.join('data_packed', site, fileName);
    currentFd = fs.openSync(fullPath, 'w');
    currentBytes = 0;
    currentRecords = 0;
    currentHash = crypto.createHash('sha256');
  }

  function closeCurrentShard() {
    if (currentFd === null) return;
    fs.closeSync(currentFd);
    currentFd = null;
    if (currentBytes >= HARD_ASSERT_BYTES) {
      throw new Error(`Shard exceeded 50 MB limit: ${currentRelFile} (${formatMB(currentBytes)} MB)`);
    }
    shards.push({
      file: currentRelFile,
      records: currentRecords,
      bytes: currentBytes,
      sha256: currentHash.digest('hex'),
    });
    totalCompressedBytes += currentBytes;
    console.log(
      `[pack:${site}] wrote ${currentRelFile} | records=${currentRecords} | size=${formatMB(currentBytes)} MB`
    );
    partNum++;
  }

  function flushBatch(lines) {
    if (lines.length === 0) return;
    const rawBuf = Buffer.from(lines.join('\n') + '\n', 'utf8');
    const gzBuf = zlib.gzipSync(rawBuf, { level: 9 });

    if (currentFd !== null && currentBytes > 0 && currentBytes + gzBuf.length > MAX_SHARD_BYTES) {
      closeCurrentShard();
    }
    if (currentFd === null) {
      openNewShard();
    }

    fs.writeSync(currentFd, gzBuf);
    currentHash.update(gzBuf);
    currentBytes += gzBuf.length;
    currentRecords += lines.length;
    totalRecords += lines.length;
    lines.length = 0;
  }

  const stream = fs.createReadStream(srcPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  const batch = [];

  for await (const line of rl) {
    if (!line.trim()) continue;
    batch.push(line);
    if (batch.length >= BATCH_LINES) {
      flushBatch(batch);
    }
  }
  flushBatch(batch);
  closeCurrentShard();

  const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(
    `[pack:${site}] done | records=${totalRecords} | raw=${formatMB(rawBytes)} MB -> packed=${formatMB(totalCompressedBytes)} MB (${shards.length} shards) | ${elapsedSec}s`
  );

  return {
    source: src,
    rawBytes,
    totalRecords,
    totalCompressedBytes,
    shards,
  };
}

async function main() {
  fs.mkdirSync(PACKED_DIR, { recursive: true });
  const manifest = {
    generatedAt: new Date().toISOString(),
    maxShardBytes: MAX_SHARD_BYTES,
    batchLines: BATCH_LINES,
    compression: 'gzip-level-9-multimember',
    datasets: {},
  };

  for (const ds of DATASETS) {
    manifest.datasets[ds.site] = await packDataset(ds);
  }

  const manifestPath = path.join(PACKED_DIR, 'manifest.json');
  const tmpPath = `${manifestPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmpPath, manifestPath);

  console.log(`[pack] manifest written: ${manifestPath}`);
}

main().catch((err) => {
  console.error('[pack] FAIL:', err);
  process.exit(1);
});
