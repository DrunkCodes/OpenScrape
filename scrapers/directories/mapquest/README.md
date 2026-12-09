# MapQuest Real-Time Data

> **Free-trial notice:** free (non-paying) Apify accounts receive a **free sample of 2 businesses** per run with an upgrade reminder. **Paid Apify plans get the full dataset** with no sample cap.

Live local-business intelligence from MapQuest: keyword search across any US city or neighbourhood, nearby category discovery, full business-page enrichment, and email/social discovery — streamed to your dataset as structured JSON in real time.

## Who is it for?

- **Agencies & local SEO teams** building citation lists, coverage maps, and competitor sets per city.
- **Sales & outreach teams** building geo-targeted lead lists with phones, ratings, and contact emails.
- **Market researchers & analysts** tracking categories (restaurants, clinics, gyms, hotels) across territories.
- **Data teams & CRMs** syncing fresh place data — names, addresses, coordinates, hours, ratings — on a schedule.
- **AI agents** answering “what's near me” questions with structured, current business data.

Use cases: local lead generation, franchise territory mapping, competitor discovery per ZIP code, review-count and rating monitoring, opening-hours audits, multi-city category censuses.

## Features

| Checkbox | What it does |
|---|---|
| 🔎 Keyword search (default on) | One or more keyword + location tasks (e.g. `restaurants` in `Manhattan, New York, NY`). Optional exact coordinates + radius filter with per-row distance. |
| 📡 Nearby discovery | Auto-search a set of categories around one location — no keywords needed. Rows tagged `featureType: "nearby"`. |
| 🔗 Scrape by URL | Paste MapQuest business links and get the same field-rich record for each. Rows tagged `featureType: "scrape_by_url"` with `sourceUrl` + `linkMatch`. |
| 🎯 Lead filters | Minimum rating, require-a-phone, category-contains. Apply to search + nearby rows. |
| 📧 Business-details enrichment | Adds structured street/city/state/postal-code, weekly opening hours, and fills phone/website/rating from the full business page — on the same row (`detailsFetched: true`). |
| 📧 Email & social discovery | Visits the business website to find contact emails (`emails[]`) and social profiles (`socials[]`). |
| 🔔 Webhooks | JSON or Slack push per record, in real time. Failures never stop the run. |

Every discovered business is exported — enrichment adds fields to the row, it never drops partial records.

## Input reference

- `searchTasks[]` — `{ query*, location, placesPerQuery (≤50), latitude, longitude, radiusMeters (50–100000) }`. Demo prefill: `restaurants | Manhattan, New York, NY` and `coffee shops | Seattle, WA`.
- `placesPerQuery` (default **10**), `placesPerCategory` (default **10**), `maxItems` (default 10000), `maxConcurrency` (default 8), `requestDelayMs` (default 150).
- `nearbyCategories[]`, `nearbyLocation`, `scrapeUrls[]`, `minRating`, `requirePhone`, `categoryFilter`.
- `fetchPlaceDetails` (default off — fast cards), `fetchEmails` (default off).
- `webhookUrl`, `webhookFormat` (`json` | `slack`), `proxyConfiguration` (residential US by default), `language`, `country`.

Empty input runs a useful demo: restaurants in Manhattan (10 rows).

## Output fields

`featureType, title, category, categories[], address (+ addressLine/city/state/postalCode/country with enrichment), phone, website, emails[], socials[], rating, reviewCount, ratingSource, description, priceLevel, openingHours{}, latitude, longitude, imageUrl, placeId, mqId, mapquestUrl, position, distanceMeters, detailsFetched, searchQuery, searchLocation, searchTaskLabel, sourceUrl, linkMatch, scrapedAt`.

The run summary (key-value store `OUTPUT`) reports features, task counts, records, enrichment counts, webhook deliveries, errors, spending-limit flag, and the `paywall` object.

## Webhooks (JSON + Slack)

Set `webhookUrl` to any HTTPS URL (your CRM, a Slack incoming webhook, Zapier/Make, Google Sheets via Apps Script) and pick `webhookFormat`:

- `json` — the full record object, one POST per business.
- `slack` — a compact Slack message (name, category, rating, phone, address, MapQuest link).

Delivery is fire-and-forget after each dataset push: a failing endpoint is counted in `webhooksFailed` but never stops the run.

## MCP / AI-agent usage

Pair this Actor with the [Apify MCP server](https://docs.apify.com/platform/integrations/mcp) so agents can call it with natural language. Example question an agent can answer with one run:

> “Find the 10 highest-rated taco spots in Austin, TX with phone numbers, and post the top 3 to Slack.”

The agent maps this to `searchTasks: [{ query: "tacos", location: "Austin, TX", placesPerQuery: 10 }]`, `minRating: 4`, `requirePhone: true`, plus your Slack `webhookUrl`.

## FAQ

- **Which proxy should I use?** The default Apify residential US proxy. Set `country: "uk"` (or another code) to route elsewhere.
- **What does the free trial include?** 2 businesses per run plus an upgrade reminder. Upgrade to any paid Apify plan for full runs.
- **How fresh is the data?** Every run collects live MapQuest listings and streams them to the dataset — schedule runs for a refresh cadence.
- **Do filters drop businesses?** Keyword/nearby filters (rating, phone, category) skip non-matching rows by design; scrape-by-URL links are always exported. Detail enrichment never drops rows.
- **How is billing charged?** Pay-per-event: one `result` event per exported business. When your spending limit is hit, the run stops cleanly and reports it.

## Local development

```bash
cp local.input.example.json local.input.json
cp .env.example .env   # add PROXY_* credentials
npm install
npm run start:local    # fast demo: 10 rows, no enrichment
npm run build          # compile check
```

Local runs use the residential proxy credentials from `.env` and never apply the free-tier gate unless you export `APIFY_USER_IS_PAYING` / `APIFY_USER_PRICING_TIER`.
