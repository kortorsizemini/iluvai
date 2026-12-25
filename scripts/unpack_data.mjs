import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT, 'data_packed', 'manifest.json');

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

async function verifyShard(shard) {
  const fullPath = path.join(ROOT, shard.file);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing shard: ${shard.file}`);
  }
  const actualBytes = fs.statSync(fullPath).size;
  if (actualBytes !== shard.bytes) {
    throw new Error(`Size mismatch on ${shard.file}: expected ${shard.bytes}, got ${actualBytes}`);
  }
  const actualHash = await sha256File(fullPath);
  if (actualHash !== shard.sha256) {
    throw new Error(`SHA-256 mismatch on ${shard.file}: expected ${shard.sha256}, got ${actualHash}`);
  }

  let count = 0;
  let firstLine = null;
  let lastLine = null;

  const gunzip = zlib.createGunzip();
  const input = fs.createReadStream(fullPath);
  const stream = input.pipe(gunzip);
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  for await (const line of rl) {
    if (!line.trim()) continue;
    count++;
    if (firstLine === null) firstLine = line;
    lastLine = line;
  }

  if (count !== shard.records) {
    throw new Error(`Record count mismatch on ${shard.file}: expected ${shard.records}, got ${count}`);
  }
  if (firstLine !== null) JSON.parse(firstLine);
  if (lastLine !== null) JSON.parse(lastLine);
  return count;
}

async function restoreShardToStream(shard, outStream) {
  const fullPath = path.join(ROOT, shard.file);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing shard: ${shard.file}`);
  }
  const actualHash = await sha256File(fullPath);
  if (actualHash !== shard.sha256) {
    throw new Error(`SHA-256 mismatch on ${shard.file}: expected ${shard.sha256}, got ${actualHash}`);
  }

  await new Promise((resolve, reject) => {
    const input = fs.createReadStream(fullPath);
    const gunzip = zlib.createGunzip();
    input.on('error', reject);
    gunzip.on('error', reject);
    gunzip.on('data', (chunk) => {
      if (!outStream.write(chunk)) {
        gunzip.pause();
        outStream.once('drain', () => gunzip.resume());
      }
    });
    gunzip.on('end', resolve);
    input.pipe(gunzip);
  });
}

async function main() {
  const argv = new Set(process.argv.slice(2));
  const verifyOnly = argv.has('--verify');
  const force = argv.has('--force');

  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error(`Manifest not found: ${MANIFEST_PATH}`);
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

  for (const [site, info] of Object.entries(manifest.datasets)) {
    if (verifyOnly) {
      let sum = 0;
      for (const shard of info.shards) {
        sum += await verifyShard(shard);
      }
      if (sum !== info.totalRecords) {
        throw new Error(`Total mismatch for ${site}: expected ${info.totalRecords}, got ${sum}`);
      }
      console.log(`[verify:${site}] OK | shards=${info.shards.length} | records=${sum}`);
      continue;
    }

    const outPath = path.join(ROOT, info.source);
    if (fs.existsSync(outPath) && !force) {
      console.log(`[unpack:${site}] skipped (already exists: ${info.source}; pass --force to overwrite)`);
      continue;
    }

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const tmpPath = `${outPath}.${process.pid}.tmp`;
    const outStream = fs.createWriteStream(tmpPath);

    for (const shard of info.shards) {
      console.log(`[unpack:${site}] extracting ${shard.file} (${shard.records} records)...`);
      await restoreShardToStream(shard, outStream);
    }

    await new Promise((resolve, reject) => {
      outStream.on('error', reject);
      outStream.end(resolve);
    });
    fs.renameSync(tmpPath, outPath);
    console.log(`[unpack:${site}] restored ${info.source} (${info.totalRecords} records)`);
  }
}

main().catch((err) => {
  console.error('[unpack] FAIL:', err);
  process.exit(1);
});
