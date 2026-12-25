import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDir, saveJsonAtomic } from './src/common.mjs';
import { crawlDokichat } from './src/dokichat.mjs';
import { crawlKhuiai } from './src/khuiai.mjs';
import { crawlRubii } from './src/rubii.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');

function parseArgs(argv) {
  const args = {
    site: 'all',
    maxPages: 0,
    allLanguages: false,
    includeCreators: false,
    enrich: false,
    concurrencyKhuiai: 4,
    delayRubii: 150,
    delayDokichat: 450,
    reset: false,
  };

  for (const raw of argv) {
    if (raw === '--all-languages') args.allLanguages = true;
    else if (raw === '--include-creators') args.includeCreators = true;
    else if (raw === '--enrich') args.enrich = true;
    else if (raw === '--reset') args.reset = true;
    else if (raw.startsWith('--site=')) args.site = raw.slice('--site='.length).toLowerCase();
    else if (raw.startsWith('--max-pages=')) args.maxPages = Math.max(0, Number.parseInt(raw.slice('--max-pages='.length), 10) || 0);
    else if (raw.startsWith('--concurrency-khuiai=')) {
      args.concurrencyKhuiai = Math.max(1, Number.parseInt(raw.slice('--concurrency-khuiai='.length), 10) || 4);
    } else if (raw.startsWith('--delay-rubii=')) {
      args.delayRubii = Math.max(0, Number.parseInt(raw.slice('--delay-rubii='.length), 10) || 0);
    } else if (raw.startsWith('--delay-dokichat=')) {
      args.delayDokichat = Math.max(0, Number.parseInt(raw.slice('--delay-dokichat='.length), 10) || 0);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  ensureDir(DATA_DIR);

  const selected =
    args.site === 'all' ? ['khuiai', 'rubii', 'dokichat'] : args.site.split(',').map((s) => s.trim()).filter(Boolean);

  console.log('[runner] starting sites:', selected.join(', '), '| options:', JSON.stringify(args));

  const tasks = selected.map((site) => {
    if (site === 'khuiai') {
      return {
        site,
        promise: crawlKhuiai({
          outDir: path.join(DATA_DIR, 'khuiai'),
          maxPages: args.maxPages,
          allLanguages: args.allLanguages,
          includeCreators: args.includeCreators,
          concurrency: args.concurrencyKhuiai,
          reset: args.reset,
        }),
      };
    }
    if (site === 'rubii') {
      return {
        site,
        promise: crawlRubii({
          outDir: path.join(DATA_DIR, 'rubii'),
          maxPages: args.maxPages,
          delayMs: args.delayRubii,
          enrich: args.enrich,
          reset: args.reset,
        }),
      };
    }
    if (site === 'dokichat') {
      return {
        site,
        promise: crawlDokichat({
          outDir: path.join(DATA_DIR, 'dokichat'),
          maxPages: args.maxPages,
          delayMs: args.delayDokichat,
          enrich: args.enrich,
          reset: args.reset,
        }),
      };
    }
    return {
      site,
      promise: Promise.reject(new Error(`Unknown site: ${site}`)),
    };
  });

  const settled = await Promise.allSettled(tasks.map((t) => t.promise));
  const summary = {
    updatedAt: new Date().toISOString(),
    options: args,
    results: {},
  };

  let hadError = false;
  for (let i = 0; i < tasks.length; i++) {
    const site = tasks[i].site;
    const outcome = settled[i];
    if (outcome.status === 'fulfilled') {
      summary.results[site] = { ok: true, ...outcome.value };
    } else {
      hadError = true;
      summary.results[site] = {
        ok: false,
        error: outcome.reason?.message ?? String(outcome.reason),
      };
      console.error(`[runner] ${site} FAILED:`, outcome.reason);
    }
  }

  saveJsonAtomic(path.join(DATA_DIR, 'summary.json'), summary);

  console.log('\n=== SUMMARY ===');
  for (const [site, info] of Object.entries(summary.results)) {
    if (info.ok) {
      console.log(
        `  ${site.padEnd(10)} OK | total=${info.total} newThisRun=${info.newThisRun} pages=${info.pagesFetched} completed=${info.completed} -> ${info.file}`
      );
    } else {
      console.log(`  ${site.padEnd(10)} FAIL | ${info.error}`);
    }
  }

  if (hadError) process.exitCode = 1;
}

main().catch((err) => {
  console.error('[runner] fatal:', err);
  process.exit(1);
});
