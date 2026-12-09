# AGENTS.md — OpenScrape Guide for AI Agents

OpenScrape is a self-contained open-source collection of **113+ real-time web scrapers** with a unified CLI, machine-readable `catalog.json`, JSON Schemas for every scraper, and a built-in stdio **MCP server**.

## Fast 3-Step Workflow for Agents

### 1. Discover the right scraper
Read `catalog.json` or run:
```bash
node packages/cli/bin/openscrape.mjs list
node packages/cli/bin/openscrape.mjs list --category jobs --json
node packages/cli/bin/openscrape.mjs search "real estate" --json
```

### 2. Inspect the exact input schema
NEVER guess input field names. Always inspect the schema first:
```bash
node packages/cli/bin/openscrape.mjs schema <slug>
```
This outputs the exact JSON Schema (`properties`, `required`, `enum`, `default`, `description`) for `<slug>`.

### 3. Run the scraper with a proxy & parameters
```bash
node packages/cli/bin/openscrape.mjs run <slug> \
  --proxy "http://user:pass@host:port" \
  --country us \
  --input '{"...": "..."}' \
  --out output.json
```

- You can also set `PROXY_URL` (or `PROXY_HOST`, `PROXY_PORT`, `PROXY_USERNAME`, `PROXY_PASSWORD`, `PROXY_COUNTRY`) in `.env` at the repo root and omit `--proxy`.
- To stream JSON to stdout instead of writing a file, omit `--out`.
- To pass large inputs, use `--input-file path/to/input.json` or pipe JSON via stdin.
- If a scraper's `node_modules` is not installed yet, the CLI automatically runs `npm install` in that scraper's folder on first run (pass `--no-install` to disable).

## Using the Built-In MCP Server

Start the zero-dependency stdio MCP server:
```bash
node packages/mcp/bin/openscrape-mcp.mjs
```

Exposed MCP tools:
1. `list_scrapers({ category?, query? })`
2. `get_scraper_schema({ slug })`
3. `run_scraper({ slug, input, proxy?, country?, useProxy?, maxReturnItems? })`

## Categories

- `directories` — Google Maps, Apple Maps, Bing Maps, Yelp, YellowPages, BBB, Foursquare, Manta, etc.
- `jobs` — LinkedIn Jobs, Indeed, Glassdoor, Google Jobs, ZipRecruiter, Remote OK, Wellfound, Greenhouse, Lever, etc.
- `ecommerce` — Amazon, eBay, Etsy, Walmart, Wayfair, Shopify, StockX, Poshmark, Depop, Vinted, Grailed, Mercari, etc.
- `social` — X (Twitter), Reddit, TikTok, LinkedIn (People, Posts, Data, Keyword Monitors, Intent Finders).
- `b2b-finance` — Crunchbase, G2, Clutch, Trustpilot, Product Hunt, Companies House, OpenCorporates, CoinGecko, Polymarket.
- `home-services` — Angi, HomeAdvisor, Houzz, Thumbtack, Bark, Checkatrade.
- `travel` — Airbnb, Booking.com, Tripadvisor, OpenTable, Resy.
- `healthcare-legal` — Avvo, FindLaw, Healthgrades, Psychology Today.
- `real-estate` — Zillow, Redfin, Realtor.com.

## Verifying Scraped Emails

When scraping leads or contacts with email addresses, pair OpenScrape with **[OpenVerify](https://github.com/DrunkCodes/OpenVerify)** (CLI + MCP server) to filter out invalid, disposable, or undeliverable emails:
```bash
openverify bulk output.json --only-deliverable --out verified.json
```

## Repo Hygiene Rules
- Never commit `.env`, `local.input.json`, or any real proxy credentials.
- After adding or modifying a scraper, run `npm run catalog:generate` and `npm run audit:secrets`.
