# Yell Real-Time Data

Live UK business directory intelligence from Yell: search any trade or service by town, city, or postcode, then pull full listings — phone numbers, addresses, websites, categories, services, opening hours, ratings, and public reviews. Checkbox features let you enable only what you need, and every business is streamed to your dataset in real time as structured JSON.

> **Free plan notice:** on the Apify Free plan this Actor exports a small sample per run (2 records). Upgrade to a paid Apify plan for full, unlimited exports.

## Who is this for

Built for agencies, local-SEO teams, sales teams, recruiters, and CRM owners working with UK businesses:

- **Lead generation** — pull plumbers, electricians, solicitors, accountants, restaurants, salons, garages… complete with phones and websites, ready for outreach.
- **Local SEO & citation audits** — see which businesses in a town carry ratings, review counts, working websites, and a complete address.
- **Market & competitor research** — size any trade in any postcode: how many players, how well reviewed, who has their own site.
- **CRM & enrichment pipelines** — stream records straight into Google Sheets, Airtable, HubSpot, or Pipedrive through webhooks.
- **Franchise & multi-site monitoring** — track your own listings, or a competitor's, across many locations for presence and contact accuracy.
- **AI agents & MCP workflows** — feed live directory answers into an agent (see below).

## Feature matrix

| Feature | What it does | Default |
|---|---|---|
| 🔎 **Business search** | Multi-task search: pair a keyword ("plumbers", "indian restaurants", "solicitors") with any UK location ("Bristol", "Leeds", "BS1"). Each task collects its businesses across result pages — every business is a row with name, category, phone, area, rating, and listing link. | **On** |
| 🎯 **Business details & reviews** | Enriches **every** row in place: overview text, full address and postcode, extra phone numbers, website, categories, products & services, opening hours, geo coordinates, and recent customer reviews. Enrich, never filter — every business is still exported even when a listing has little detail. | **On** |
| 📧 **Find emails** | Reads the business's own website — the one already collected for the listing — and adds a publicly listed contact email where one is available. Best-effort and lightweight, so the fast search path stays fast. | Off |
| 🧭 **Lead details** | Discovers the business's own website when the listing does not give one, then adds its publicly available emails, extra phone numbers, and social profiles where they can be verified against the business name and area. | Off |
| 🔗 **Scrape By URL** | Paste Yell business listing links to collect exactly those businesses — same output as search. | Off |
| 🌐 **Webhooks** | JSON or Slack. Every record is POSTed to your URL the moment it is collected — CRM, Zapier, Make, n8n. | Off |

Features combine freely: search + business details is the classic deep run; search + **Find emails** is the fast outreach run (name, phone, website, email); search + lead details is the deep prospecting run; Scrape By URL re-collects a listing you already know.

**Find emails vs Lead details:** *Find emails* reuses the website the listing already gave you, so it is cheap and quick — turn it on when you just need an address to reach out to. *Lead details* does more: it also hunts down a website when the listing has none and gathers extra numbers and social profiles, which is slower per business.

## Input reference

### 🔎 Business search

| Field | Type | Default | Notes |
|---|---|---|---|
| `enableSearch` | boolean | `true` | Master switch for search. |
| `searchTasks` | array | 2 demo rows | One row per search: `keyword`, `location`, optional `maxResults`. |
| `maxResultsPerTask` | integer | `10` | Default cap per task; override per task with `maxResults`. |
| `maxPagesPerTask` | integer | `5` | Safety cap on how many result pages of one search to collect. |

Example `searchTasks`:

```json
[
    { "keyword": "plumbers", "location": "Bristol", "maxResults": 10 },
    { "keyword": "electricians", "location": "London", "maxResults": 25 },
    { "keyword": "indian restaurants", "location": "BS1", "maxResults": 10 }
]
```

Keywords work best as the trade or service you would type into a search box ("builders", "hairdressers", "emergency plumbers", "solicitors"). Locations accept a town or city, or a postcode / postcode area (add the postcode to sharpen the area).

### 🎯 Business details & reviews

| Field | Type | Default | Notes |
|---|---|---|---|
| `enableBusinessDetails` | boolean | `true` | Adds the full listing and recent reviews to each row in place. |
| `maxReviewsPerBusiness` | integer | `3` | How many recent reviews to attach per business (0 disables review capture). |

### 📧 Emails & lead details

| Field | Type | Default | Notes |
|---|---|---|---|
| `fetchEmails` | boolean | `false` | Reads each business's own already-collected website for a publicly listed contact email. Best-effort and lightweight — fills `email` / `emails` where an address is available. |
| `enableContactDiscovery` | boolean | `false` | Discovers the website when the listing has none, then adds emails, extra phones, and socials where they verify against the business name and area. Off by default because it adds time per business. |

### 🔗 Scrape By URL

| Field | Type | Default | Notes |
|---|---|---|---|
| `enableScrapeByUrl` | boolean | `false` | Master switch. |
| `scrapeUrls` | string[] | `[]` | Yell business listing links, e.g. `https://www.yell.com/biz/mogford-prescott-ltd-bristol-7860112/`. |

### ⚙️ Output & limits

| Field | Type | Default | Notes |
|---|---|---|---|
| `maxItems` | integer | `10000` | Global cap on total rows across all features. |
| `concurrency` | integer | `4` | Parallel detail lookups (1–8). |
| `delayBetweenRequestsMs` | integer | `1200` | Polite pacing between collections (0–5000 ms). |
| `webhookUrl` | string | `""` | Optional real-time push URL. |
| `webhookFormat` | string | `json` | `json` or `slack`. |
| `proxyConfiguration` | object | Apify RESIDENTIAL (UK) | Apify residential proxy, on by default. |

## Output field reference

Every row is one business:

| Field | Description |
|---|---|
| `name`, `profileUrl`, `businessId` | Business identity and its listing link. |
| `primaryCategory`, `categories` | Trade / business type. |
| `phone`, `phones`, `phoneLabels` | Contact numbers (labels such as "Freephone", "Mobile"). |
| `address`, `streetAddress`, `town`, `postcode`, `areaServed`, `location` | Location fields. |
| `latitude`, `longitude` | Map coordinates when published. |
| `website`, `websiteDomain`, `websiteConfidence` | The business's own site, when known. |
| `email`, `emails` | Contact emails (Find emails, or Lead details). |
| `socials`, `facebookUrl`, `instagramUrl`, `linkedinUrl`, `twitterUrl` | Social profiles (Lead details). |
| `strapline`, `description`, `services`, `openingHours` | Listing content. |
| `rating`, `ratingScale`, `reviewCount`, `reviews[]` | Ratings and recent reviews (`author`, `rating`, `date`, `title`, `body`). |
| `sponsored`, `yearsWithYell` | Listing markers. |
| `businessDetails`, `contactDiscovery`, `emailDiscovery` | Which enrichments ran for this row. |
| `searchKeywords`, `searchLocation`, `searchTaskLabel`, `position` | Where the row came from. |
| `scrapedAt` | Collection timestamp. |

## Webhook guide

Every record is always saved to the run's dataset. A webhook is an **additional** real-time push the moment each record is collected. Delivery failures never stop the run.

**JSON** (`webhookFormat: "json"`) — the full record object, exactly as in the dataset:

```json
{
    "name": "Mogford Prescott Ltd",
    "primaryCategory": "Plumbers",
    "phone": "+441172050596",
    "town": "Bristol",
    "website": "https://www.mogfordprescott.co.uk",
    "rating": 4.4,
    "profileUrl": "https://www.yell.com/biz/mogford-prescott-ltd-bristol-7860112/"
}
```

**Slack** (`webhookFormat: "slack"`) — a Slack-friendly message payload (`{ "text": "…" }`) you can POST directly to a Slack incoming webhook:

```
📍 *Mogford Prescott Ltd*
Category: Plumbers  •  Rating: 4.4/5 (12 reviews)
Phone: +441172050596
Address: 12 High St, Westbury-on-Trym, Bristol, BS9 3DU
Website: https://www.mogfordprescott.co.uk
View listing
```

## Using with AI agents (MCP)

This Actor works as a tool for AI agents through the **Apify MCP server**, so an assistant can answer live UK business questions without you writing code.

Example question you can ask an MCP-enabled assistant:

> "Find 20 electricians in Leeds with a rating of at least 4, and give me their phone numbers and websites."

The assistant calls this Actor, reads the structured dataset, and answers directly. Pair it with a Sheets/Airtable tool to have the results written straight into your workspace.

## FAQ

**Does it need a proxy?** The Actor routes through Apify's residential proxy (United Kingdom) by default and needs no setup from you. Change the country in the Connection section only if you need a different route.

**What does the free plan get me?** A small sample of 2 records per run so you can see the output shape. Paid plans export everything you request.

**How fresh is the data?** Every run collects live from the directory at run time — opening hours, ratings, review counts, and contact details reflect the moment of collection.

**Can I only get the fast fields?** Yes. Turn off *Business details & reviews* for a lighter, faster run that still gives you name, category, phone, area, rating, and listing link.

**Can I re-collect a specific business later?** Yes — use *Scrape By URL* with any Yell business listing link.

**Do I need to paginate myself?** No. Results flow into your dataset continuously and memory stays light, so large runs are safe.

## Delivery

- **Structured output** — one JSON row per business in the run's dataset, plus a run summary (including a `paywall` object) in the key-value store.
- **Real-time streaming** — rows are written as they are collected, so downstream jobs can start immediately.
- **Free trial** — on the Apify Free plan, runs are capped at 2 records, then finish gracefully with an upgrade notice.
- **Webhooks** — optional JSON or Slack push per record.
