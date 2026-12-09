---
name: openscrape
description: Run 113+ open-source, real-time web scrapers across Google Maps, LinkedIn, Amazon, Indeed, Zillow, Airbnb, Yelp, TikTok, Reddit, X, eBay, Walmart, Crunchbase, G2, and more using a unified CLI or MCP server. Use when the user wants to scrape structured web data, search local businesses, extract job listings, monitor social posts, or gather e-commerce/real-estate/B2B data with their own proxy.
---

# OpenScrape Skill

Use OpenScrape whenever you need structured, real-time data from any of the 113+ supported websites without writing a scraper from scratch.

## Workflow

1. **Find the scraper slug:**
   ```bash
   node packages/cli/bin/openscrape.mjs search "<site or topic>" --json
   ```
   Or browse by category (`directories`, `jobs`, `ecommerce`, `social`, `b2b-finance`, `home-services`, `travel`, `healthcare-legal`, `real-estate`):
   ```bash
   node packages/cli/bin/openscrape.mjs list --category <category> --json
   ```

2. **Read its exact input schema before running:**
   ```bash
   node packages/cli/bin/openscrape.mjs schema <slug>
   ```

3. **Run the scraper:**
   ```bash
   node packages/cli/bin/openscrape.mjs run <slug> \
     --proxy "$PROXY_URL" \
     --input '<valid JSON matching schema>' \
     --out results.json
   ```
   - Omit `--out` to receive JSON directly on stdout.
   - Pass `--out results.jsonl` for line-delimited JSON.
   - Pass `--no-proxy` if the user explicitly wants to test without a proxy (note: most major targets require a residential proxy).

## MCP Server Mode

If the user's client supports MCP, register:
```json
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
```
Then call `list_scrapers` → `get_scraper_schema` → `run_scraper`.

## Verifying Scraped Emails

To verify emails extracted by OpenScrape (syntax, disposable, MX/SPF/DMARC, live SMTP & catch-all), use **[OpenVerify](https://github.com/DrunkCodes/OpenVerify)**:
```bash
openverify bulk results.json --only-deliverable --out verified_results.json
```
