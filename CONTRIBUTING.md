# Contributing to OpenScrape

Thank you for helping keep **OpenScrape** up to date! Websites change their HTML and APIs frequently, so community fixes and new scrapers are hugely appreciated.

## Fixing an Existing Scraper

1. Locate the scraper under `scrapers/<category>/<slug>/`.
2. Install its dependencies and test locally:
   ```bash
   cd scrapers/<category>/<slug>
   npm install
   cp .env.example .env   # add your own proxy credentials
   ```
3. Run via the unified CLI from the repo root:
   ```bash
   node packages/cli/bin/openscrape.mjs run <slug> --input '{...}' --out test.json
   ```
4. Before opening a PR, run the secret scanner:
   ```bash
   npm run audit:secrets
   ```

## Adding a New Scraper

1. Place it under `scrapers/<category>/<slug>/` with:
   - `package.json` (`"license": "Apache-2.0"`)
   - `src/localMain.ts` (reads `LOCAL_INPUT` JSON path, uses `PROXY_URL` / `PROXY_HOST` env vars, writes results to `outputFile`)
   - `.actor/input_schema.json` (valid JSON Schema describing all input fields)
   - `README.md`
2. Regenerate the catalog and README tables:
   ```bash
   npm run catalog:generate
   node scripts/generate-readme.mjs
   ```
3. Run `npm run audit:secrets` and open a Pull Request!
