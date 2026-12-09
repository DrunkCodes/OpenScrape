# Foursquare Real-Time Data — Live Place & Local Business Intelligence

**Live Foursquare place data for local market mapping, prospecting and coverage research:** keyword + location search, nearby category discovery, full place profiles, ratings, review counts, visitor reviews, opening hours, price level, category, full address, phone, website, email and social profiles. Every place streams to your dataset row-by-row while the run is still working — results start appearing in seconds.

> ⚠️ **Free Apify plan notice:** Free-tier accounts receive **2 results per run**. Upgrade to any paid Apify plan for unlimited exports. This is stated here, in the Actor input form, and in the run log — it is a policy limit, not an error.

## Who this is for

- **Local SEO & multi-location agencies** mapping a client's category across a city, suburb by suburb
- **Lead-generation teams** building outreach lists of real local businesses with phone, email and website
- **Market & expansion analysts** sizing how many competitors, cafés, gyms or clinics exist in an area
- **Franchise & site-selection teams** comparing commercial density between neighbourhoods
- **CRM & RevOps engineers** streaming clean local-business rows into HubSpot, Airtable, Sheets, Make, Zapier or n8n
- **AI agents & automations** that need structured place data through the Apify MCP server

## What you can do with it

- **Build an outreach-ready local prospect list** — search "dentists in Brooklyn, NY" or "solar installers in Austin, TX" and export name, category, full address, phone, website, email and socials, one row per business.
- **Map a whole neighbourhood in one run** — enable Nearby discovery, tick cafés, restaurants, hotels, gyms and dentists, and sweep every category around a location at once.
- **Score a market before you enter it** — count competitors per area with ratings and review counts as demand signals, then compare towns.
- **Monitor a shortlist of places** — paste Foursquare place links or IDs and refresh their full profiles on a schedule for competitor tracking.
- **Enrich existing business lists** — turn a list of places into outreach-ready records with contact details from the businesses' own websites.
- **Alert your team in real time** — every new row can be pushed to Slack or a CRM webhook the moment it is collected.

## Features

| Feature | What it does | Output (`featureType`) |
|---|---|---|
| 🔎 **Place search** *(on by default)* | Keyword + location search with its own limit per row, result ordering, radius and "open now" filter | `search` |
| 📡 **Nearby discovery** | Sweep 16 business categories around one location, up to 50 places per category | `nearby` |
| ✨ **Full place profiles** *(on by default)* | Adds opening hours, price level, popularity, rating, rating count, photos and amenities **to the same row** | `search` / `nearby` (`detailsFetched: true`) |
| ⭐ **Reviews & tips** | Adds public visitor reviews and tips, capped per place, to the same row | `search` / `nearby` (`reviews`) |
| 📧 **Contact details from the business website** | Adds published emails, extra phone numbers and social profiles to the same row | `search` / `nearby` |
| 🔗 **Scrape places by URL** | Full structured row for any Foursquare place link or place ID | `scrape_by_url` |

**Enrichment, not filtering:** enrichment always happens **in place**. A place found by search stays **one row** and gains fields (`detailsFetched: true`). No duplicate rows, no dropped places — every discovered place always reaches the dataset, so run time and cost stay predictable. Enrichment adds a little extra time per place.

## Quick start (10 places in seconds)

The Actor comes prefilled for an instant demo run:

1. Click **Start** — no configuration needed.
2. Defaults: Place search on, two example searches (`coffee shops` in Austin, TX and `pizza` in Chicago, IL), **10 places per search**, full place profiles on.
3. Watch the dataset fill row-by-row in real time.

### Example searches that work well

| Goal | Keyword | Location |
|---|---|---|
| Local prospect list | `dentists` | `Brooklyn, NY` |
| Trade prospecting | `plumbers`, `roofers`, `electricians` | `Manchester` (country `gb`) |
| Food & drink coverage | `coffee shops`, `bakeries`, `pizza` | `Austin, TX` |
| Fitness & wellness | `gyms`, `yoga studios`, `pilates` | `Chicago, IL` |
| Health & clinics | `dentists`, `physiotherapists`, `chiropractors` | `Toronto` (country `ca`) |
| Hospitality supply | `hotels`, `bars`, `restaurants` | `Miami, FL` |
| Brand monitoring | a business name, e.g. `blue bottle coffee` | `San Francisco, CA` |

## Full input reference

### 🔎 Place search (on by default)

| Field | Type | Default | Notes |
|---|---|---|---|
| `enableSearch` | boolean | `true` | Master switch for keyword search |
| `searchTasks` | array of objects | 2 demo rows | One row per search, each row carries its own limit |
| `searchTasks[].query` | string | — | Keyword, category or business name. Required |
| `searchTasks[].location` | string | — | City, neighbourhood, state or postcode. Required unless centre coordinates are set |
| `searchTasks[].placesPerQuery` | integer | `10` | 1–50 for this row |
| `searchTasks[].latitude` / `longitude` | number | — | Optional centre for a map-area search |
| `searchTasks[].radiusMeters` | integer | — | Distance limit; requires both coordinates |
| `placesPerQuery` | integer | `10` | Default limit for rows that leave it empty (1–50) |
| `searchSort` | select | `relevance` | `relevance`, `distance`, `rating` |
| `searchOpenNow` | boolean | `false` | Only places open at the moment the run starts |

### 📡 Nearby discovery

| Field | Type | Default | Notes |
|---|---|---|---|
| `enableNearby` | boolean | `false` | Sweep categories around one location |
| `nearbyCategories` | array | cafés, restaurants, hotels, gyms, dentists | 16 categories available, including pharmacies, banks, lawyers, real estate, auto repair |
| `nearbyLocation` | string | — | City or area to sweep. Required when this section is on |
| `placesPerCategory` | integer | `10` | 1–50 per selected category |
| `nearbyRadiusMeters` | integer | `2000` | Distance limit around the middle of the location |

### ✨ Enrichment, reviews & contact details

| Field | Type | Default | Notes |
|---|---|---|---|
| `fetchPlaceDetails` | boolean | `true` | Adds the full profile to every place found — one row per place |
| `enableReviews` | boolean | `false` | Adds public reviews/tips to the same row |
| `reviewsMaxPerPlace` | integer | `10` | 1–50 reviews per place |
| `enableLeadDetails` | boolean | `false` | Adds emails, extra phones and socials published on the business's own website |

### 🔗 Scrape places by URL

| Field | Type | Default | Notes |
|---|---|---|---|
| `enableScrapeByUrl` | boolean | `false` | Resolve specific places into full rows |
| `scrapeUrls` | array of strings | `[]` | A Foursquare place link or a bare place ID per entry, e.g. `https://foursquare.com/v/central-park/40f9cfd0f964a5202d6c1fe3` |

### 🔑 Access

| Field | Type | Default | Notes |
|---|---|---|---|
| `foursquareApiKey` | string (hidden) | — | Optional. Paste your own Foursquare developer key to use your own quota and premium fields. Leave empty to use the Actor's shared access. Never logged, never exported, never sent to webhooks |

### ⚙️ Delivery & connection

| Field | Type | Default | Notes |
|---|---|---|---|
| `country` | string | `us` | Context for bare locations, so "Manchester" with `gb` searches Manchester, GB |
| `maxItems` | integer | `10000` | Hard ceiling on places per run |
| `webhookUrl` | string | — | Additional real-time push of every row |
| `webhookFormat` | select | `json` | `json` or `slack` |
| `proxyConfiguration` | proxy | Apify residential | Used for region-correct contact-detail lookups |

**Tip:** `country` matters for short locations. `Manchester` with `us` finds the US town; with `gb` it finds Manchester, England.

## Output field reference

One row per place. Every row is self-describing, so you can filter in the dataset or your CRM without re-running.

| Field | Description |
|---|---|
| `featureType` | `search`, `nearby` or `scrape_by_url` |
| `placeId` | Foursquare place ID — stable key for deduplication |
| `name`, `category`, `categories` | Business name and its published categories |
| `address`, `street`, `city`, `state`, `postalCode`, `country` | Full address, split for CRM import |
| `phone`, `website`, `email`, `emails` | Published contact details (all emails found when enrichment is on) |
| `socials`, `socialProfiles` | Social profile links, and one entry per network |
| `latitude`, `longitude`, `distanceMeters` | Coordinates and distance from the search centre |
| `rating`, `ratingFormatted`, `reviewCount` | Rating out of 10 plus formatted string, and the review count |
| `price` | Price level 1–4 when published |
| `hours` | Opening hours: `{ day, open, close }` per line |
| `photos` | Photo links |
| `reviews` | Public reviews/tips: `{ author, text, date, likes }` |
| `description`, `timezone`, `foursquareUrl` | Business description, timezone and its Foursquare link |
| `hasPhone`, `hasWebsite`, `hasEmail`, `hasHours` | Contactability tags — filter without dropping rows |
| `detailsFetched`, `leadDetailsEnriched`, `premiumFieldsAvailable` | Which enrichments ran for this row |
| `searchQuery`, `searchLocation` | Which search produced the row |
| `collectedAt` | ISO timestamp of collection (freshness stamp) |

Rows carry only documented fields — no raw source payloads are ever attached.

## Webhooks (JSON & Slack)

Every row is **always** saved to the dataset; a webhook is an *additional* real-time push. A failing webhook never stops the run.

**JSON** — the full place record:

```json
{
  "featureType": "search",
  "placeId": "40f9cfd0f964a5202d6c1fe3",
  "name": "Central Park",
  "category": "Park",
  "address": "59th St to 110th St, New York, NY 10024",
  "phone": "+1 212-310-6600",
  "website": "https://www.centralparknyc.org",
  "email": "info@centralparknyc.org",
  "rating": 9.6,
  "reviewCount": 48213,
  "hours": [{ "day": "Mon", "open": "06:00", "close": "01:00" }],
  "hasPhone": true,
  "hasEmail": true,
  "collectedAt": "2026-10-02T12:00:00.000Z"
}
```

**Slack** — a formatted message with the headline facts and links.

Send to Slack by pasting an incoming-webhook URL, choosing **Slack message**, and running. The same works for Discord, Zapier, Make, n8n, Google Sheets and any CRM that accepts a JSON POST.

## Use it from an AI agent (MCP)

Every Actor on Apify is available to AI agents through the Apify MCP server, so an assistant can build a local prospect list on request:

> "Use the Foursquare Real-Time Data actor to find coffee shops in Austin, TX with their phone numbers, websites, ratings and opening hours, and give me a table sorted by rating."

The agent returns the same structured rows you see in the dataset — nothing extra to configure.

## Practical notes

- **Order of results** — `searchSort` decides ranking *before* your per-row limit is applied, so "closest first" and "highest rated first" are honoured.
- **Per-row limits** — a search row collects at most 50 places; `maxItems` caps the whole run.
- **Deduplication** — a place found by two searches is written once.
- **Cost control** — turn off full profiles for a cheap, instant sweep; turn on reviews or contact details only when you need them.
- **Freshness** — rows are collected at run time and carry `collectedAt`. Schedule the Actor to keep a market map current.

## FAQ

**Do I need my own Foursquare key?**
No. The Actor runs on its shared access out of the box. Business hours, ratings, review counts and reviews are part of Foursquare's **premium developer data** — when your access level does not include them the run continues and every row keeps everything else (name, category, address, phone, website, email, socials, coordinates). Paste your own key in the Access section for your own quota and premium fields.

**Why do some rows have no email, hours or rating?**
Because the business itself does not publish them. Rows are never invented and never dropped — filter in the dataset instead. Turn on **contact details from the business website** to find more emails.

**How fresh is the data?**
Every run reads live place records at run time. `collectedAt` on each row tells you exactly when.

**Do you use proxies?**
Yes. Region-correct residential connections are used for the contact-detail lookups that visit a business's own website, so results match the country you target. Core place collection does not need them.

**Is there a free trial?**
Yes — free Apify accounts receive a 2-result sample per run with an upgrade reminder in the log. Paid plans get full, uncapped output.

**Can I stop enrichment from slowing a big run?**
Yes. Turn off **Add full place profiles** for the fastest possible sweep, then re-run with enrichment when you have the shortlist you want.

## Local development (owner)

```bash
npm install
cp .env.example .env          # add your own connection settings and key (git-ignored)
cp local.input.example.json local.input.json
npm run start:local           # writes output/local_results.jsonl
npm run smoke                 # end-to-end checks with no external calls
npm run typecheck && npm run build
```

Owner Console setup:

- `FOURSQUARE_API_KEY` — shared Foursquare developer access key used when a user does not supply their own.
- `FREE_TIER_MODE` = `limit` (default) or `block`; `FREE_TIER_MAX_ITEMS` = `2`.
- `PPE_EVENT_NAME` = `result` (must match the monetization event in the Console).
- Proxy: residential, US by default.

Never commit `.env` or `local.input.json`.
