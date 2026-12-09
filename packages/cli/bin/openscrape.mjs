#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  REPO_ROOT,
  getScraper,
  getScraperSchema,
  listScrapers,
  loadCatalog,
  runScraper,
} from '../src/runner.mjs';

function printHelp() {
  console.log(`
OpenScrape — 110+ Open-Source, Agent-Ready Real-Time Web Scrapers

Usage:
  openscrape list [--category <name>] [--json]        List all scrapers
  openscrape categories [--json]                      List all categories
  openscrape search <query> [--json]                  Search scrapers by site, tag, or field
  openscrape info <slug> [--json]                     Show scraper details & quickstart
  openscrape schema <slug>                            Print exact JSON input schema (agent-friendly)
  openscrape run <slug> [options]                     Run a scraper with your proxy & parameters

Run Options:
  --input '<json>'          Inline JSON input parameters
  --input-file <path>       Path to a JSON input file (or pipe JSON via stdin)
  --proxy <url>             Proxy URL (e.g. http://user:pass@host:port) [env: PROXY_URL]
  --country <code>          2-letter proxy country code (e.g. us, gb, de) [env: PROXY_COUNTRY]
  --no-proxy                Disable proxy for this run
  --out <file>              Write results to .json or .jsonl file (defaults to stdout JSON)
  --no-install              Do not auto-install scraper npm dependencies

Examples:
  openscrape list --category jobs
  openscrape search "real estate"
  openscrape schema google-maps
  openscrape run google-maps --proxy http://user:pass@host:10000 \\
    --input '{"enableSearch":true,"searchTasks":[{"query":"dentists","location":"Austin, TX"}],"placesPerQuery":20}' \\
    --out dentists.json
`);
}

function parseFlags(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

async function readStdinIfPiped() {
  if (process.stdin.isTTY) return '';
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf-8').trim();
}

async function main() {
  const { positionals, flags } = parseFlags(process.argv.slice(2));
  const cmd = positionals[0];

  if (!cmd || cmd === 'help' || flags.help) {
    printHelp();
    return;
  }

  if (cmd === 'categories') {
    const catalog = loadCatalog();
    if (flags.json) {
      console.log(JSON.stringify(catalog.categories, null, 2));
      return;
    }
    console.log(`\nCategories (${catalog.categories.length} total, ${catalog.totalScrapers} scrapers):\n`);
    for (const c of catalog.categories) {
      console.log(`  ${c.id.padEnd(20)} ${String(c.count).padStart(3)} scrapers  —  ${c.label}`);
    }
    console.log('');
    return;
  }

  if (cmd === 'list') {
    const items = listScrapers({ category: flags.category });
    if (flags.json) {
      console.log(JSON.stringify(items, null, 2));
      return;
    }
    const grouped = new Map();
    for (const item of items) {
      const list = grouped.get(item.categoryLabel) ?? [];
      list.push(item);
      grouped.set(item.categoryLabel, list);
    }
    console.log(`\nOpenScrape Catalog (${items.length} scrapers):\n`);
    for (const [label, list] of grouped.entries()) {
      console.log(`## ${label} (${list.length})`);
      for (const s of list) {
        const badge = s.usesPlaywright ? '[browser]' : '[http]   ';
        console.log(`  ${s.slug.padEnd(28)} ${badge} ${s.description.slice(0, 88)}`);
      }
      console.log('');
    }
    return;
  }

  if (cmd === 'search') {
    const query = positionals.slice(1).join(' ');
    if (!query) {
      console.error('Error: provide a search query, e.g. "openscrape search jobs"');
      process.exit(1);
    }
    const items = listScrapers({ query });
    if (flags.json) {
      console.log(JSON.stringify(items, null, 2));
      return;
    }
    console.log(`\nFound ${items.length} scrapers matching "${query}":\n`);
    for (const s of items) {
      console.log(`  ${s.slug.padEnd(28)} [${s.category}] ${s.description.slice(0, 80)}`);
    }
    console.log('');
    return;
  }

  if (cmd === 'info') {
    const slug = positionals[1];
    if (!slug) {
      console.error('Error: specify a scraper slug, e.g. "openscrape info google-maps"');
      process.exit(1);
    }
    const scraper = getScraper(slug);
    if (!scraper) {
      console.error(`Unknown scraper "${slug}". Try "openscrape search ${slug}".`);
      process.exit(1);
    }
    if (flags.json) {
      console.log(JSON.stringify(scraper, null, 2));
      return;
    }
    console.log(`\n${scraper.name} (${scraper.slug})`);
    console.log(`Category:    ${scraper.categoryLabel} (${scraper.category})`);
    console.log(`Path:        ${scraper.path}`);
    console.log(`Runtime:     ${scraper.usesPlaywright ? 'Node.js + Playwright' : 'Node.js HTTP (fast, no browser)'}`);
    console.log(`Description: ${scraper.description}`);
    console.log(`Input keys:  ${(scraper.inputKeys ?? []).slice(0, 15).join(', ')}`);
    console.log(`\nInspect full schema:  openscrape schema ${scraper.slug}`);
    console.log(`Run scraper:          openscrape run ${scraper.slug} --proxy "$PROXY_URL" --input '{...}'\n`);
    return;
  }

  if (cmd === 'schema') {
    const slug = positionals[1];
    if (!slug) {
      console.error('Error: specify a scraper slug, e.g. "openscrape schema google-maps"');
      process.exit(1);
    }
    const schema = getScraperSchema(slug);
    console.log(JSON.stringify(schema, null, 2));
    return;
  }

  if (cmd === 'run') {
    const slug = positionals[1];
    if (!slug) {
      console.error('Error: specify a scraper slug, e.g. "openscrape run google-maps --input \'{...}\'"');
      process.exit(1);
    }

    let inputObj = {};
    if (flags['input-file']) {
      const p = resolve(process.cwd(), String(flags['input-file']));
      if (!existsSync(p)) {
        console.error(`Error: input file not found: ${p}`);
        process.exit(1);
      }
      inputObj = JSON.parse(readFileSync(p, 'utf-8'));
    } else if (flags.input) {
      inputObj = JSON.parse(String(flags.input));
    } else {
      const piped = await readStdinIfPiped();
      if (piped) {
        inputObj = JSON.parse(piped);
      }
    }

    const result = await runScraper({
      slug,
      input: inputObj,
      proxy: typeof flags.proxy === 'string' ? flags.proxy : undefined,
      country: typeof flags.country === 'string' ? flags.country : undefined,
      useProxy: flags['no-proxy'] ? false : undefined,
      outputFile: typeof flags.out === 'string' ? flags.out : undefined,
      autoInstall: !flags['no-install'],
      captureOutput: false,
    });

    if (flags.out) {
      console.error(`[openscrape] Saved ${result.count} items to ${result.outputFile}`);
    } else {
      console.log(JSON.stringify(result.items, null, 2));
    }

    if (!result.ok) {
      process.exit(result.exitCode || 1);
    }
    return;
  }

  console.error(`Unknown command: "${cmd}". Run "openscrape --help" for usage.`);
  process.exit(1);
}

main().catch((err) => {
  console.error(`[openscrape] Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
