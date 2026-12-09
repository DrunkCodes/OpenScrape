#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const FORBIDDEN_FILES = new Set([
  '.env',
  '.env.local',
  'local.input.json',
]);

const SKIP_DIRS = new Set(['node_modules', '.git', '.openscrape-tmp', 'dist']);

const SECRET_PATTERNS = [
  { name: 'Apify API token', regex: /apify_api_[A-Za-z0-9]{20,}/g },
  { name: 'OpenAI/Stripe key', regex: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9]{24,}\b/g },
  { name: 'GitHub PAT', regex: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g },
  { name: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  {
    name: 'Inline proxy credentials',
    regex: /https?:\/\/[a-zA-Z0-9._-]{3,40}:[^@\s"'`\/]{6,64}@[a-zA-Z0-9.-]+:\d{2,5}/g,
    ignore: /(username:password|user:pass|your_username|proxy_user|test-password|private\.invalid|proxy-host)/i,
  },
  { name: 'Private key block', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
];

const findings = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    const rel = relative(REPO_ROOT, full);

    if (st.isDirectory()) {
      walk(full);
      continue;
    }

    if (FORBIDDEN_FILES.has(name) || /^local\..+\.input\.json$/i.test(name)) {
      findings.push({ file: rel, issue: `Forbidden file: ${name}` });
      continue;
    }

    if (st.size > 2 * 1024 * 1024) continue;
    let content;
    try {
      content = readFileSync(full, 'utf-8');
    } catch {
      continue;
    }

    for (const { name: ruleName, regex, ignore } of SECRET_PATTERNS) {
      regex.lastIndex = 0;
      let match;
      while ((match = regex.exec(content)) !== null) {
        if (rel.replace(/\\/g, '/') === 'scripts/secret-scan.mjs') break;
        if (ignore && ignore.test(match[0])) continue;
        findings.push({ file: rel, issue: `${ruleName}: ${match[0].slice(0, 48)}...` });
        break;
      }
    }
  }
}

walk(REPO_ROOT);

if (findings.length === 0) {
  console.log('Secret scan passed: 0 issues found.');
  process.exit(0);
} else {
  console.error(`Secret scan found ${findings.length} potential issue(s):`);
  for (const f of findings) {
    console.error(`  [!] ${f.file} -> ${f.issue}`);
  }
  process.exit(1);
}
