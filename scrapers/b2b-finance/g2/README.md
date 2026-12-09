# G2 Real-Time Data

> **Free-plan notice:** on the Apify free plan this Actor returns a **2-result free trial** per run so you can verify the output shape. Upgrade to a paid Apify plan for full, unlimited exports.

G2 is the world's largest B2B software marketplace — millions of verified peer reviews across thousands of software categories. **G2 Real-Time Data** turns that marketplace into structured, streaming JSON: software products by keyword and category, full product profiles with vendor, website, category, ratings and alternative tools, plus capped customer-review collection — all delivered to your dataset the moment each row is collected.

## Who this is for

- **SaaS analysts & researchers** tracking category leaders, Grid movement and review velocity
- **Competitive-intelligence teams** watching rival products, pricing signals and alternative mentions
- **Agencies & outbound teams** building software-buyer lead lists with vendor websites and categories
- **Review-monitoring workflows** streaming fresh customer reviews into a CRM, sheet or Slack channel
- **AI agents & RAG pipelines** that need clean, current software facts with source URLs

## What you get

| Feature | What it does | Default |
|---|---|---|
| 🔎 Product Search | Keyword search across G2's catalog (e.g. `crm software`, `asana`). One SaaS product per row: name, vendor, website, category, rating, review volume. | **On** |
| 🧩 Enrich with full product details | Fills each search row **in place** with the full profile — vendor, website, headquarters, pricing, alternatives, freshest rating (`details_fetched=true`). No second row, no dropped records. | Off |
| 📂 Category Browse | Sweep a whole G2 category (`crm`, `project-management`, …) for its listed products. | Off |
| ⭐ Reviews | Customer reviews for specific products — rating, title, body, author, date — with a per-product cap. | Off |
| 🔗 Scrape By URL | Paste any G2 product, category or review page; the page type is detected and returned as matching rows. | Off |
| 🔔 Delivery | Every row streams to the dataset **and** can be pushed to your webhook (JSON or Slack). | Off |
| 🌐 Connection | Apify residential (US) on by default, overridable per run. | On |

## Input reference

### Product Search
- `searchTasks` (array): one row per keyword — `{ "query": "crm software", "maxResults": 10 }`.
- `searchMaxResults` (integer, default `10`): default cap per keyword (1–200).

### Product details
- `searchFetchFullDetails` (boolean, default `false`): enrich every search row in place. Adds a little extra time per record.

### Category Browse
- `categories` (string list): category slugs or URLs, e.g. `crm`, `https://www.g2.com/categories/project-management`.
- `categoryMaxResults` (integer, default `10`): cap per category (1–500).

### Reviews
- `reviewProducts` (string list): product slugs or URLs, e.g. `asana`.
- `maxReviewsPerProduct` (integer, default `10`): cap per product (1–500).

### Scrape By URL
- `scrapeUrls` (string list): any G2 product, category, review or comparison URL.

### Output & limits
- `maxItems` (integer, default `1000`): global cap across all features.
- `concurrency` (integer, default `3`, 1–8): parallel detail lookups.

## Output field reference

Every row carries `featureType` (which feature produced it), `scrapedAt` and `url` (the source G2 page).

**Product rows** (`product_search`, `category_browse`, `scrape_by_url`):

| Field | Meaning |
|---|---|
| `product_slug` / `product_name` / `product_url` | Identity of the SaaS product |
| `tagline` / `description` | Short and long vendor copy |
| `vendor_name` / `company_name` | Owning company |
| `website` | Vendor's own website |
| `company_size` / `headquarters` / `founded` | Company facts (full details) |
| `category` / `category_url` / `categories` | G2 placement |
| `rating` / `star_rating` | Average rating, 0–5 |
| `review_count` | Number of G2 reviews |
| `pricing_model` / `starting_price` / `free_trial` / `has_free_version` | Commercials (full details) |
| `alternatives` | Rival tools G2 lists as alternatives |
| `details_fetched` | `true` when the full profile was merged in place |
| `search_query` / `position` | Provenance for search rows |

**Review rows** (`reviews`): `review_id`, `product_slug`, `product_name`, `product_url`, `rating`, `title`, `body`, `author`, `author_title`, `company_size`, `industry`, `date`, `verified`, `helpful_count`, `position`.

## Webhook guide

Set `webhookUrl` to receive **an additional real-time push** on top of the dataset (the dataset always gets every row).

- **JSON** (`webhookFormat: "json"`): the full record object is POSTed — ideal for Zapier, Make, n8n, or your own server.
- **Slack** (`webhookFormat: "slack"`): a compact Slack message with the product/vendor, category, rating, review volume and a link back to G2.

Delivery is fire-and-forget: a failed webhook never stops the run and never blocks dataset writes; the log notes any delivery failure.

## Using this Actor with AI agents (MCP)

This Actor is MCP-ready. Connect it through the Apify MCP server and ask in plain language, for example:

> "Use the G2 Real-Time Data Actor to find project-management software, include full product details, and give me the top ratings with vendor websites."

The agent maps your question to `searchTasks` + `searchFetchFullDetails` and reads the structured rows back from the dataset.

## FAQ

**Do I need my own proxy?**
No. Apify residential (US) is on by default. Local developers can use any residential pool via `.env` (see `.env.example`). Connection details never appear in logs or output — only the region and pool size are reported.

**What does the free plan include?**
A 2-result free trial per run, with a clear "free tier limit reached" message and a `paywall` block on the OUTPUT. Paid plans get full, uncapped output.

**How fresh is the data?**
Every row is collected live when your run executes and stamped with `scrapedAt`. Product Search returns what G2 lists right now; the details toggle enriches each row from its product profile so ratings and review counts are current.

**Why did my run return few or no rows?**
G2 occasionally refuses bursts of lookups. The Actor retries each page on a fresh route, skips unresolvable pages with a sanitized message (`Temporary network issue …`), and always exports everything else it found. Lower `concurrency` or a different proxy country usually clears it.

**Will reviews slow my run down?**
Reviews is a separately capped feature (default 10 per product), so its volume is always predictable. Product Search stays fast unless you enable full-detail enrichment, which adds a little extra time per record.

## Local development

```bash
cp .env.example .env        # fill in your residential credentials
cp local.input.example.json local.input.json
npm run start:local         # runs src/localMain.ts → output/local_results.json
npm run build               # tsc → dist/
npm run typecheck           # tsc --noEmit
```


