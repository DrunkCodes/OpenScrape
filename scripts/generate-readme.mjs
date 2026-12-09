#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const catalog = JSON.parse(readFileSync(join(REPO_ROOT, 'catalog.json'), 'utf-8'));

const CATEGORY_EMOJI = {
  directories: '📍',
  jobs: '💼',
  ecommerce: '🛒',
  social: '💬',
  'b2b-finance': '🏢',
  'home-services': '🛠️',
  travel: '✈️',
  'healthcare-legal': '🩺',
  'real-estate': '🏠',
};

const categoryNav = catalog.categories
  .map((c) => {
    const anchor = `${c.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${c.count}`;
    return `- ${CATEGORY_EMOJI[c.id] ?? '•'} [**${c.label}**](#${c.id}) (${c.count} scrapers) — ${c.description}`;
  })
  .join('\n');

const categorySections = catalog.categories
  .map((c) => {
    const items = catalog.scrapers.filter((s) => s.category === c.id);
    const rows = items
      .map((s) => {
        const runtime = s.usesPlaywright ? '`Playwright`' : '`HTTP`';
        const desc = s.description.replace(/\|/g, '\\|');
        return `| [**${s.name}**](${s.path}) | \`${s.slug}\` | ${runtime} | ${desc} |`;
      })
      .join('\n');

    return `<a id="${c.id}"></a>
### ${CATEGORY_EMOJI[c.id] ?? ''} ${c.label} (${c.count})

> ${c.description}

| Platform | CLI / MCP Slug | Engine | What It Scrapes |
| :--- | :--- | :---: | :--- |
${rows}
`;
  })
  .join('\n');

const readme = `# OpenScrape

> **${catalog.totalScrapers} open-source, real-time web scrapers for the internet's most in-demand sites — built for humans and AI agents.**
>
> Plug in your proxy, pass your search parameters, and extract structured JSON / JSONL from **Google Maps, LinkedIn, Amazon, Indeed, Zillow, Airbnb, Yelp, TikTok, X (Twitter), Reddit, eBay, Walmart, Shopify, Crunchbase, Glassdoor, G2, Trustpilot**, and **${catalog.totalScrapers - 17}+ more platforms** — via one unified CLI or built-in MCP server.

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Scrapers](https://img.shields.io/badge/Scrapers-${catalog.totalScrapers}%2B-blue.svg)](#complete-scraper-directory)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933.svg)](https://nodejs.org/)
[![MCP Ready](https://img.shields.io/badge/MCP-Ready-purple.svg)](#ai-agent--mcp-server-setup)
[![BYO Proxy](https://img.shields.io/badge/Proxy-Bring%20Your%20Own-orange.svg)](#bring-your-own-proxy)

---

## Why OpenScrape?

Most open-source scraper repositories cover **one** website and break when you try to wire them into an AI agent or automated pipeline.

**OpenScrape** is a single, Apache-2.0-licensed monorepo giving away **${catalog.totalScrapers} production TypeScript scrapers** across **${catalog.categories.length} major categories** with:

- **One Unified CLI** — \`openscrape list\`, \`openscrape search\`, \`openscrape schema <slug>\`, and \`openscrape run <slug>\`
- **Built-In MCP Server (Zero Dependencies)** — Connect Claude, Cursor, Antigravity, Windsurf, or any MCP client in 10 seconds
- **Machine-Readable Catalog & JSON Schemas** — \`catalog.json\`, \`AGENTS.md\`, and \`SKILL.md\` so AI agents can discover any scraper, inspect its exact input schema, and run it autonomously
- **Bring Your Own Proxy (BYO Proxy)** — Works with *any* HTTP/HTTPS/SOCKS residential or datacenter proxy (DataImpulse, Bright Data, Oxylabs, Smartproxy, IPRoyal, etc.) via a single \`PROXY_URL\` or \`--proxy\` flag
- **Mostly Pure HTTP (Fast & Cheap)** — ~85% of scrapers use fast HTTP/TLS extraction without spinning up a headless browser
- **Zero Platform Lock-In** — Runs 100% locally on Node.js 18+ (and still ships with \`Dockerfile\` + \`.actor/input_schema.json\` if you prefer containerized runs)

---

## 30-Second Quickstart

### 1. Clone & Configure Your Proxy
\`\`\`bash
git clone https://github.com/DrunkCodes/OpenScrape.git
cd OpenScrape
cp .env.example .env
# Edit .env and set PROXY_URL=http://username:password@proxy-host:port
\`\`\`

### 2. Discover Scrapers & Inspect Input Schema
\`\`\`bash
# List all ${catalog.totalScrapers} scrapers
node packages/cli/bin/openscrape.mjs list

# Search by site, industry, or data type
node packages/cli/bin/openscrape.mjs search "real estate"
node packages/cli/bin/openscrape.mjs list --category jobs

# Print the exact JSON Schema for any scraper
node packages/cli/bin/openscrape.mjs schema google-maps
\`\`\`

### 3. Plug In Parameters & Scrape!
\`\`\`bash
node packages/cli/bin/openscrape.mjs run google-maps \\
  --proxy "http://user:pass@proxy-host:10000" \\
  --country us \\
  --input '{"enableSearch":true,"searchTasks":[{"query":"dentists","location":"Austin, TX"}],"placesPerQuery":20}' \\
  --out dentists.json
\`\`\`

> **Tip:** On the first run of any scraper, the CLI automatically runs \`npm install\` inside that scraper's folder so you only download dependencies for the scrapers you actually use. Omit \`--out\` to stream JSON directly to stdout, or use \`--out results.jsonl\` for JSON Lines.

---

## AI Agent & MCP Server Setup

OpenScrape ships with a zero-dependency **Model Context Protocol (MCP)** server at [\`packages/mcp/bin/openscrape-mcp.mjs\`](packages/mcp/bin/openscrape-mcp.mjs).

Add this to your **Claude Desktop**, **Claude Code**, **Cursor**, **Windsurf**, or **Antigravity** MCP config:

\`\`\`json
{
  "mcpServers": {
    "openscrape": {
      "command": "node",
      "args": ["/absolute/path/to/OpenScrape/packages/mcp/bin/openscrape-mcp.mjs"],
      "env": {
        "PROXY_URL": "http://username:password@proxy-host:10000",
        "PROXY_COUNTRY": "us"
      }
    }
  }
}
\`\`\`

Your agent immediately gets three tools:
1. **\`list_scrapers\`** — Search or filter all ${catalog.totalScrapers} scrapers by category or keyword
2. **\`get_scraper_schema\`** — Read the exact JSON Schema, defaults, and required parameters before running
3. **\`run_scraper\`** — Execute the scraper with your proxy and return structured JSON records directly into context

For coding agents working directly in the repo, see [\`AGENTS.md\`](AGENTS.md), [\`SKILL.md\`](SKILL.md), and [\`catalog.json\`](catalog.json).

---

## Bring Your Own Proxy

Pass your proxy in whichever way fits your workflow:

| Method | Example |
| :--- | :--- |
| **CLI flag** | \`--proxy "http://user:pass@host:port" --country us\` |
| **Single env var** | \`PROXY_URL=http://user:pass@host:port\` in \`.env\` |
| **Split env vars** | \`PROXY_HOST\`, \`PROXY_PORT\`, \`PROXY_USERNAME\`, \`PROXY_PASSWORD\`, \`PROXY_COUNTRY\` in \`.env\` |
| **No proxy (testing)** | \`--no-proxy\` (works on lighter targets; residential proxies recommended for major sites) |

---

## Categories Overview

${categoryNav}

---

## Complete Scraper Directory

${categorySections}

---

## Project Structure

\`\`\`text
OpenScrape/
├── packages/
│   ├── cli/                 # Unified CLI (list, search, info, schema, run)
│   └── mcp/                 # Zero-dependency stdio MCP server for AI agents
├── scrapers/
│   ├── directories/         # 24 local & business directory scrapers
│   ├── ecommerce/           # 22 e-commerce, retail & resale marketplace scrapers
│   ├── jobs/                # 21 job board & ATS scrapers
│   ├── social/              # 17 social media, monitor & intent scrapers
│   ├── b2b-finance/         # 11 B2B, company registry, SaaS & finance scrapers
│   ├── home-services/       # 6 home services & trades scrapers
│   ├── travel/              # 5 travel, hotels & dining scrapers
│   ├── healthcare-legal/    # 4 doctor, therapist & attorney directory scrapers
│   └── real-estate/         # 3 real estate scrapers (Zillow, Redfin, Realtor)
├── scripts/
│   ├── generate-catalog.mjs # Rebuilds catalog.json from all scraper schemas
│   ├── generate-readme.mjs  # Rebuilds README scraper tables from catalog.json
│   └── secret-scan.mjs      # Verifies zero credentials/secrets before commits
├── catalog.json             # Machine-readable index of all ${catalog.totalScrapers} scrapers
├── AGENTS.md                # Instructions for autonomous coding agents
├── SKILL.md                 # Agent Skill definition
└── LICENSE                  # Apache-2.0
\`\`\`

---

## Verify Scraped Emails with OpenVerify

Scraping leads is only half the workflow — before sending outreach, verify your extracted emails with our open-source Go sibling project **[OpenVerify](https://github.com/DrunkCodes/OpenVerify)** (Apache-2.0, zero external dependencies, live SMTP + catch-all + disposable detection):

\`\`\`bash
# 1. Scrape leads with OpenScrape
node packages/cli/bin/openscrape.mjs run google-maps \\
  --proxy "$PROXY_URL" \\
  --input '{"enableSearch":true,"searchTasks":[{"query":"dentists","location":"Austin, TX"}],"fetchEmails":true,"placesPerQuery":50}' \\
  --out leads.json

# 2. Verify emails & keep only deliverable leads with OpenVerify
openverify bulk leads.json --only-deliverable --out verified_leads.json
\`\`\`

Both **OpenScrape** and **OpenVerify** ship with built-in **MCP servers**, so AI agents can scrape leads and verify every email end-to-end.

---

## Contributing

Websites evolve constantly! If a target changes its layout or API, PRs are very welcome. See [\`CONTRIBUTING.md\`](CONTRIBUTING.md) for testing and submission instructions.

## Disclaimer & Responsible Use

OpenScrape is released under the **Apache-2.0 License** for educational, research, and legitimate data-extraction purposes. Users are solely responsible for complying with applicable laws, data privacy regulations, robots.txt, rate limits, and the Terms of Service of any target website they scrape.

---

If OpenScrape saved you weeks of engineering time, consider giving the repo a **⭐ Star** so other developers and AI builders can find it!
`;

writeFileSync(join(REPO_ROOT, 'README.md'), readme, 'utf-8');
console.log(`Generated README.md with ${catalog.totalScrapers} scrapers across ${catalog.categories.length} categories.`);
