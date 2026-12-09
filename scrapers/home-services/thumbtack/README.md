# Thumbtack Real-Time Data

Collect live Thumbtack service-pro data for any US market and stream it straight into your dataset. Give the actor a trade and a city — `handyman` in `Austin, TX`, `plumbers` in `San Francisco, CA` — and it returns one clean row per pro with the business name, trade, services offered, service area, rating, review count, review volume, trust badges, how long they take to respond, how many times they have been hired, the review snippet shown on their card, their full business description, business city and ZIP, team size, founding year, and the public review text behind their rating. Add the optional features and you can also read a pro's published reviews as their own rows, or point the actor at links you already have and get complete records for everything on them.

> **Free trial:** free Apify accounts collect a 2-result sample per run. Upgrade to a paid plan for full, unlimited exports.

---

## Who it is for

- **Lead-gen agencies** building fresh outreach lists of local service businesses by trade and city.
- **Local SEO and marketing teams** benchmarking how service pros present themselves in a market.
- **CRMs and RevOps teams** enriching pipelines with a pro's trade, service area, rating and review volume.
- **Marketplaces and suppliers** mapping which pros operate in which city and what they advertise.
- **Sales teams** prioritising prospects by hire count, rating and how quickly they respond.
- **Researchers and AI agents** feeding structured local-services data into an analysis or an agent workflow.

## Use cases

1. **Build a city list of one trade.** Every handyman in Austin with rating, review count, hires and profile link — ready for outreach.
2. **Score prospects before you call.** Sort by rating, review volume, hire count and response time to work the best-fit pros first.
3. **Enrich your CRM.** Each row carries a stable pro ID, trade, service area, city and ZIP so it joins cleanly to your own records.
4. **Track a market over time.** Run the same task on a schedule and diff the rows to see who is new and how ratings and hire counts move.
5. **Harvest review text.** Pull published reviews as their own rows for sentiment, objection-handling and proof points.
6. **Collect a market you already know.** Paste a city link or a trade link and get every pro it carries in one go.

---

## Features

Every feature is a checkbox. Run only what you need.

| Feature | Default | What it gives you |
|---|---|---|
| **🔎 Pro Search** | **On** | Pros for each trade + city row: name, trade, services, service area, rating, review count, badges, hires, response time, review snippet, profile link. |
| **🎯 Lead details** | **On** | Merges extra published details into every pro row — description, business city/state/ZIP, business type, founding year, team size, published review count, latest review date. Never a second row, never a filtered list. |
| **📍 Pro Details** | Off | Complete records for links you already have. Pro links, trade links, or a whole city link (which expands into every pro it carries). |
| **Reviews** | Off | Published reviews as their own rows: reviewer, rating, date, full text. Join back on proId or profileUrl. |
| **🔗 Scrape By URL** | Off | Collect everything on links you paste. Mixed lists of pro, trade and city links are fine. |

Two options shape how far a search reaches:

- **Default max pros per task** (default `10`) — the cap for each trade + city row.
- **Related categories to widen into** (default `4`) — when a trade + city has fewer pros than its cap, nearby trades are checked to fill it. Set it to `0` for the fastest, most literal runs.
- **Max total items** (default `10`) — the global cap for the whole run.

---

## Input reference

### 🔎 Pro Search

| Field | Type | Default | Notes |
|---|---|---|---|
| `enableProSearch` | boolean | `true` | Turn trade + city discovery on or off. |
| `searchTasks` | array | `[{ "category": "handyman", "location": "Austin, TX", "maxResults": 10 }]` | One row per trade + city. |
| `searchTasks[].category` | string | — | The trade or service, e.g. `handyman`, `house cleaning`, `tv mounting`, `roofers`, `movers`, `interior painters`. Common trades resolve to the closest matching category. |
| `searchTasks[].location` | string | — | City and two-letter state, e.g. `Austin, TX`, `San Francisco, CA`, `Brooklyn, NY`. |
| `searchTasks[].maxResults` | integer | `10` | Cap for this row. |
| `maxResultsPerTask` | integer | `10` | Default cap for every row that does not set its own. |
| `maxRelatedCategoriesPerTask` | integer | `4` | How many nearby trades may fill a row that came up short. `0` disables widening. |

Example:

```json
{
    "enableProSearch": true,
    "searchTasks": [
        { "category": "house cleaning", "location": "Austin, TX", "maxResults": 50 },
        { "category": "plumbers", "location": "San Francisco, CA", "maxResults": 50 },
        { "category": "movers", "location": "Chicago, IL", "maxResults": 25 }
    ],
    "maxResultsPerTask": 10,
    "maxRelatedCategoriesPerTask": 4,
    "maxItems": 200
}
```

### 🎯 Lead details

| Field | Type | Default | Notes |
|---|---|---|---|
| `enableLeadDetails` | boolean | `true` | Enrich each pro row in place. Adds a little extra time per pro. Pros with no extra details are still exported. |

### 📍 Links you already have

| Field | Type | Default | Notes |
|---|---|---|---|
| `enableProDetails` | boolean | `false` | Collect complete records for links you supply. |
| `proUrls` | string[] | `[]` | Pro links, trade links, or city links. |
| `maxReviewsPerPro` | integer | `10` | How many published reviews to read per pro when Reviews is on. |
| `enableReviews` | boolean | `false` | Export published reviews as their own rows. |
| `reviewUrls` | string[] | `[]` | Pro links to read reviews from. Falls back to `proUrls`. |

### 🔗 Scrape By URL

| Field | Type | Default | Notes |
|---|---|---|---|
| `enableScrapeByUrl` | boolean | `false` | Collect everything on the links you paste. |
| `scrapeUrls` | string[] | `[]` | Thumbtack links — pro, trade, or city. Mixed lists are fine. |

Example — a whole market plus two specific pro links:

```json
{
    "enableProSearch": false,
    "enableProDetails": true,
    "proUrls": [
        "https://www.thumbtack.com/tx/austin",
        "https://www.thumbtack.com/ca/san-francisco/plumbers"
    ],
    "enableReviews": true,
    "maxReviewsPerPro": 10,
    "maxItems": 100
}
```

### 🔔 Delivery

| Field | Type | Default | Notes |
|---|---|---|---|
| `webhookUrl` | string | `""` | Optional. Each record is also POSTed to this URL as it is collected. |
| `webhookFormat` | string | `json` | `json` = the full record; `slack` = a Slack-friendly message payload. |

### 🌐 Connection

| Field | Type | Default | Notes |
|---|---|---|---|
| `proxyConfiguration` | object | `{ "useApifyProxy": true, "apifyProxyGroups": ["RESIDENTIAL"], "apifyProxyCountry": "US" }` | US residential is on by default. Change the region or supply your own proxy URLs here if you need to. |

---

## Output fields

One row per pro. `featureType` tells you which feature produced it: `pro_search`, `pro_details`, `scrape_by_url`, or `review`.

### Pro rows (`type: "pro"`)

| Field | Type | Description |
|---|---|---|
| `name` | string | Business name as listed. |
| `profileUrl` | string | The pro's Thumbtack profile link. |
| `proId` | string | Stable pro identifier — join key for review rows. |
| `slug` | string | Business URL slug. |
| `category` / `categorySlug` | string | The trade this pro was found under. |
| `services` | string[] | Services published for this pro. |
| `serviceAreas` | string[] | Areas this pro serves, as listed. |
| `location` | string | The area the pro serves, e.g. `Austin, TX`. |
| `city` / `state` / `zipCode` | string | Business city, state and ZIP when published; otherwise the city and state they serve. |
| `rating` | number | Average rating out of 5. |
| `reviewCount` | number | Number of reviews behind the rating. |
| `reviewQualifier` | string | Thumbtack's label for the rating, e.g. `Excellent`, `Great`, `Good`. |
| `badges` | string[] | Trust signals, e.g. `Top Pro`, `Licensed`, `In high demand`, `Background Checked`. |
| `isTopPro` / `isLicensed` / `isBackgroundChecked` | boolean | Convenience flags for the badges above. |
| `hiresCount` | number | How many times this pro has been hired on Thumbtack. |
| `responseTimeHours` | number | Average response time in hours — a responsiveness signal. |
| `startingPrice` | string | The pro's quoted starting price when one is published for them. |
| `highlightedReview` | string | The review snippet shown on the pro's card. |
| `thumbnailUrl` | string | The pro's profile image. |
| `description` | string | The pro's own business description (Lead details). |
| `businessType` | string | Published business classification, e.g. `Plumber`, `GeneralContractor`, `LocalBusiness` (Lead details). |
| `foundingYear` | string | Year founded, when published. |
| `numberOfEmployees` | number | Published team size, when available. |
| `publishedReviewCount` | number | How many full reviews were read from this pro's record (Lead details). |
| `latestReviewDate` | string | Date of the most recent published review — a freshness signal. |
| `searchCategory` / `searchLocation` | string | The trade and city of the task this row came from. |
| `searchTaskIndex` / `searchTaskLabel` | number / string | Which task row produced it. |
| `position` | number | Rank within the market it was found in. |
| `detailsFetched` | boolean | `true` when Lead details hydrated this same row. Still one row per pro. |
| `featureType` | string | `pro_search`, `pro_details`, or `scrape_by_url`. |
| `scrapedAt` | string | ISO-8601 timestamp when the row was written. |

### Review rows (`type: "review"`, `featureType: "review"`)

| Field | Type | Description |
|---|---|---|
| `proId` / `proName` | string | The pro the review belongs to. |
| `profileUrl` | string | The pro's profile link. |
| `authorName` | string | Reviewer name. |
| `rating` | number | Rating given. |
| `reviewDate` | string | Date the review was published. |
| `text` | string | Full review text. |
| `category` / `city` / `state` | string | Context from the pro's record. |
| `scrapedAt` | string | ISO-8601 timestamp when the row was written. |

---

## Webhooks

Set `webhookUrl` and every record is POSTed to your URL the moment it is written to the dataset. The dataset always has the record — the webhook is an additional push. Delivery failures never stop the run or the dataset writes.

**JSON format** — the full record object, exactly as it appears in the dataset.

**Slack format** — a short message payload:

```json
{
    "text": ":wrench: *Inlay Construction*\n*Service:* handyman  •  *Rating:* 5 (3 review(s))\n*Location:* Austin, TX\n*Services:* Handyman\n<https://www.thumbtack.com/...|View profile>"
}
```

Use it with a Slack incoming webhook, Zapier, Make, n8n, a Google Apps Script receiver, or your own CRM.

---

## Use it from an AI agent (Apify MCP)

This actor works with the Apify MCP server, so an agent can run it and read the results directly.

```json
{
    "mcpServers": {
        "apify": {
            "command": "npx",
            "args": ["-y", "@apify/actors-mcp-server"],
            "env": { "APIFY_TOKEN": "<your-token>" }
        }
    }
}
```

Example questions an agent can answer with it:

- *"Find 50 house cleaning pros in Austin, TX with their ratings and how many times they've been hired, and rank them by review count."*
- *"Which licensed plumbers in San Francisco respond in under two hours, and what do their latest reviews say?"*
- *"Build a list of movers in Chicago, IL with their profile links and service areas."*

---

## FAQ

**Do I need a paid plan?** Free Apify accounts collect a small sample — 2 results per run. A paid plan lifts the cap and returns everything you asked for.

**How fresh is the data?** Every run collects live. Nothing is cached or pre-built, so what you get is what is on Thumbtack at that moment. Schedule the actor to keep a market current.

**Do I need proxies?** No. A US residential connection is configured by default for reliable collection, and it is included in the run.

**Does turning on Lead details reduce my rows?** Never. It merges extra details into the same row. A pro with no extra published details is still exported — you always get the complete list.

**Can I search more than one trade or city at once?** Yes. Add as many trade + city rows as you like; they run in parallel.

**What if a trade + city has fewer pros than my cap?** The actor widens into nearby trades to fill the cap. Set *Related categories to widen into* to `0` if you would rather get only the exact trade.

**Is phone or email included?** Thumbtack does not publish pro phone numbers or email addresses, so this actor returns the complete public lead profile instead: business name, trade, services, service area, city, ZIP, rating, review volume, badges, response time, hire count, description and the pro's profile link — everything your team needs to qualify a lead before outreach.

**Can I get reviews?** Yes — enable Reviews and paste pro links (or reuse the ones from Pro Details). Each published review becomes its own row with reviewer, rating, date and full text.

**Can I run it on one specific market?** Yes. Paste the link under *Scrape By URL* (or *Pro Details*) and it expands into every pro that link carries.

---

## Related

- **Thumbtack Real-Time Data** — this actor: pro discovery, lead details, reviews, link collection.
- Pair it with a contact-enrichment step in your own pipeline when you need direct email addresses for the businesses you collect.
