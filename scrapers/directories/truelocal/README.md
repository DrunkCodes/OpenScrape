# TrueLocal Real-Time Data

> **Free trial:** free Apify plans get a 2-result sample per run. Upgrade to a paid plan for full, unlimited exports.

Live Australian local-business data from TrueLocal — search any keyword and suburb, enrich full profiles, and collect customer reviews. Every row streams to your dataset the moment it is collected, with optional real-time webhook delivery and pay-per-event billing.

## Who it is for

- **Lead-gen agencies & local SEO teams** building outreach lists of Australian SMBs (tradies, cafes, clinics, professional services)
- **Sales prospecting & CRMs** enriching suburb-level business records with phones, websites, and emails
- **Franchise & market researchers** mapping category coverage across Australian cities
- **Reputation researchers** tracking ratings and customer reviews by business
- **AI agents & data pipelines** that need fresh, structured Australian directory data on demand

## Features

| Checkbox | What you get |
|---|---|
| 🔎 Business search (default on) | Keyword + Australian location tasks; name, phone, address, profile link per business |
| 🔗 Profile URLs | Same rows for explicit TrueLocal business URLs — enrich a list you already have |
| 🎯 Profile details (enrich in place) | Adds website, email, opening hours, categories, map position, rating to the same row — nothing is dropped |
| ⭐ Reviews | Nests customer reviews (capped per business) inside each row |
| 🔔 Webhook delivery | JSON or Slack push per record, in addition to the dataset |
| 🌐 Connection | Residential Australian proxy on by default |

## Input reference

```json
{
  "enableSearch": true,
  "searchTasks": [
    { "keyword": "plumbers", "location": "Sydney, NSW", "maxResults": 10 },
    { "keyword": "cafes", "location": "Melbourne, VIC", "maxResults": 10 }
  ],
  "enableScrapeByUrl": false,
  "scrapeUrls": ["https://www.truelocal.com.au/melbourne-vic/tlp/q-cafe-eatery-580891181"],
  "enableProfileDetails": false,
  "enableReviews": false,
  "maxReviewsPerBusiness": 10,
  "searchMaxPages": 5,
  "webhookUrl": "",
  "webhookFormat": "json"
}
```

- `searchTasks[]` — one row per search. `keyword` is what to find ("dentists", "electricians", "yoga studios"); `location` is an Australian city or suburb ("Sydney, NSW", "Bondi, NSW", "Brisbane, QLD"). `maxResults` caps that one row; leave empty to collect everything the search offers.
- Prefer the single-task shortcut? Set top-level `keyword` + `location` instead of `searchTasks`.
- `searchMaxPages` (default 5) is search depth per task.
- Profile details and reviews enrich the same row (`detailsFetched: true`). Every discovered business is exported even when no extra details are found.
- Empty input still runs a useful demo: keyword search with a small cap.

## Output fields

One row per business: `name`, `profileUrl`, `businessId`, `phone`, `street`, `suburb`, `state`, `postcode`, `fullAddress`, `lat`/`lng`, `website`, `email`, `primaryCategory`, `categories`, `description`, `ratingValue`, `reviewCount`, `openingHours`, `image`, `reviews` (+ `reviewsReturned`), `searchKeyword`, `searchLocation`, `detailsFetched`, `scrapedAt`.

## Webhooks

Set `webhookUrl` to also POST each record the moment it is collected (dataset writes always happen). `json` sends the full row; `slack` sends a Slack-friendly summary — paste a Slack incoming-webhook URL to stream results into a channel. Delivery failures never stop the run.

## MCP / AI-agent usage

Connect this Actor to the [Apify MCP server](https://docs.apify.com/platform/integrations/mcp) and ask, in plain English:

> "Find 20 plumbers in Sydney NSW with phone numbers, enrich their profiles with websites and emails, and give me the suburb breakdown."

## FAQ

- **Which proxy is used?** Residential Australian proxy by default (best match for an Australian directory). You can switch country or supply your own proxy in the Connection section.
- **How does the free trial work?** Free Apify plans export a 2-result sample per run so you can verify the shape; paid plans are uncapped.
- **How fresh is the data?** Every run collects live from the directory — what you see is what is listed right now.
- **Do I lose rows when enrichment is on?** No. Enrichment adds fields to the same row; partial rows are never dropped or duplicated.

## Output summary

Each run writes an `OUTPUT` record with `totalPushed`, `durationMs`, `errors`, `spendingLimitReached`, `notes`, and the `paywall` status (detected plan, capped/blocked flags).
