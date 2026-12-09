# Manta Real-Time Data

Collect US business data from Manta at scale: search companies by keyword and market, pull full company profiles, and enrich every row with the contact details your outreach actually needs — website, emails, and social profiles. Rows stream to your dataset as they are collected, so you can start working with results before the run has finished.

> **Free-trial notice** — on a free Apify plan, a run is capped to a **2-result sample** so you can see the shape of the data. Upgrade to a paid plan for full, unlimited exports.

---

## Who this is for

- **Lead-gen and outreach agencies** building targeted US business lists for cold email, calls, and direct mail.
- **Local SEO and marketing teams** who need to know which businesses in a market exist, what they do, and how to reach them.
- **CRM and data teams** enriching an existing company list with addresses, phone numbers, websites, and social profiles.
- **Sales ops and RevOps** sizing markets by keyword and city before committing to a territory.
- **Market researchers** comparing industry composition across metros.
- **AI-agent builders** who need a clean, structured company feed on demand (see [MCP](#mcp--ai-agents)).

---

## What you get

Every run writes one row per business to the default dataset, plus a run summary to the `OUTPUT` key-value entry.

| Feature | Default | What it does |
| --- | --- | --- |
| **Business search** | **On** | Keyword + market search. Returns name, address, phone, website, coordinates, and the company's Manta link. |
| **Company URLs** | Off | Paste specific company URLs to get the same output rows for a list you already have. |
| **Full company details** | Off | Fills the same row with the description, the complete industry path, ZIP, coordinates, claimed/owner-verified status, logo, and rating when published. |
| **Lead details (email discovery)** | Off | Visits the company's own website (when it has one) and adds contact emails and social profiles. **Standalone** — it works on its own, without full company details. |

Enrichment is **add-only**: rows are never filtered, merged away, or dropped because a detail was missing. A company that publishes nothing still gets its search row.

**Not included on purpose:** a separate reviews feature. Manta publishes public reviews for only a small minority of listings — the rating and review count that *are* published ride along on the row when you enable full company details, so you are never charged for a feature that mostly returns nothing.

---

## Quick start

1. Set **Business search** on (it already is) and press **Start**. The pre-filled demo searches `plumber` in `New York, NY` for 10 companies and returns in seconds.
2. Add a row per market you care about — for example `roofing` in `Austin, TX`, `dentist` in `Chicago, IL`.
3. Turn on **Full company details** when you want the deeper profile, and **Lead details (email discovery)** when you want emails and socials. The two are independent — enable emails alone to keep runs fast.
4. Optionally add a **Webhook URL** to push every row to your CRM or Slack as it is collected.

---

## Input reference

### Business search

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `enableSearch` | boolean | `true` | Primary feature. |
| `searchTasks[].keyword` | string | `plumber` (demo) | What to look for — `plumber`, `hvac contractor`, `dentist`, `roofing`, `advertising agency`. |
| `searchTasks[].location` | string | `New York, NY` (demo) | Market in `"City, ST"` format. `"Chicago, Illinois"` also works. |
| `searchTasks[].maxResults` | integer | `10` | Rows this one search may return. Up to **100 per search** is available in one pass. |

```json
{
  "enableSearch": true,
  "searchTasks": [
    { "keyword": "roofing", "location": "Austin, TX", "maxResults": 50 },
    { "keyword": "dentist", "location": "Chicago, IL", "maxResults": 25 }
  ]
}
```

> **Depth per search:** a single search returns up to 100 businesses. If you ask for more than that on one row, the run collects 100 and tells you in the log so you can split the search. Different keywords and neighbouring markets reach different slices of the directory.

### Company URLs

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `enableScrapeByUrl` | boolean | `false` | Look up specific company pages. |
| `scrapeUrls` | string[] | `[]` | `https://www.manta.com/c/...` links. |

### Details & enrichment

The two enrichments are **independent**. Turn on either one on its own — **Lead details (email discovery)** needs no full company profile and never slows a run down more than the website visits it makes.

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `enableListingDetails` | boolean | `false` | Full company profile on the same row. |
| `enableLeadDetails` | boolean | `false` | Emails + socials from the company's own website. Works alone. |
| `concurrency` | integer | `2` | Parallel enrichments (1–4). Higher is faster, a little harder on rate limits. |

### Delivery

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `webhookUrl` | string | `""` | Additional real-time POST per row. |
| `webhookFormat` | `json` \| `slack` | `json` | `json` = full record; `slack` = Slack message payload. |
| `proxyConfiguration` | object | Apify residential, US | Change only for another country or your own proxy URLs. |

---

## Output fields

| Field | Description |
| --- | --- |
| `type`, `platform`, `featureType` | `business`, `manta`, and `search` or `scrape_by_url`. |
| `name`, `profileUrl`, `profileId` | Company identity and its Manta link. |
| `category`, `categories` | Primary industry and the full industry path (top level → most specific). |
| `description` | Company blurb or profile description. |
| `phone`, `mobile`, `fax` | Contact numbers. |
| `website` | The company's own site, when published. |
| `email`, `emails` | Best contact address plus all addresses found (lead details). |
| `socials`, `instagram`, `facebook`, `linkedin`, `twitter` | Social profiles found on the company's site. |
| `street`, `city`, `state`, `zipCode`, `country`, `location` | Postal address, plus a joined `location`. |
| `lat`, `lng` | Coordinates, for map-ready lists. |
| `rating`, `reviewCount`, `reviews` | Public rating data, when published. |
| `logoUrl`, `claimed`, `ownerVerified` | Listing signals — claimed and owner-verified listings are managed by the business. |
| `detailsFetched`, `leadDetails` | `true` when each enrichment ran for that row. |
| `searchKeyword`, `searchLocation`, `searchTaskIndex`, `searchTaskLabel` | Which search produced the row — handy for slicing a big export. |
| `scrapedAt` | ISO timestamp. |

Sample row (search only, no enrichment):

```json
{
  "type": "business",
  "platform": "manta",
  "featureType": "search",
  "name": "Emergency Plumber NYC",
  "profileUrl": "https://www.manta.com/c/m1h9xzv/emergency-plumber-nyc",
  "profileId": "m1h9xzv",
  "phone": "(917) 695-1326",
  "website": "https://emergencyplumbernyc.org",
  "street": "New York City",
  "city": "New York Mills",
  "state": "NY",
  "lat": 40.716597,
  "lng": -73.9932128,
  "claimed": true,
  "searchKeyword": "plumber",
  "searchLocation": "New York, NY",
  "scrapedAt": "2026-09-30T11:29:44.530Z"
}
```

---

## Webhooks

Every row is always written to the dataset. A webhook is an **additional** real-time push of the same row, fired as soon as it is collected — delivery failures never stop the run.

**JSON** (`webhookFormat: "json"`) — the full record object:

```json
{
  "name": "WaterHouse Plumbing Company",
  "category": "Plumbing Engineers / Plumbers",
  "phone": "(212) 777-3003",
  "website": "https://waterhouse.nyc/",
  "email": "waterhousecompany@gmail.com",
  "profileUrl": "https://www.manta.com/c/mhzh3td/waterhouse-plumbing-company"
}
```

**Slack** (`webhookFormat: "slack"`) — a message payload you can paste straight into a Slack incoming webhook:

```json
{
  "text": ":office: *WaterHouse Plumbing Company*\n*Industry:* Plumbing Engineers / Plumbers\n(212) 777-3003\n*Website:* https://waterhouse.nyc/\n*Email:* waterhousecompany@gmail.com\n<https://www.manta.com/c/mhzh3td/waterhouse-plumbing-company|View company>"
}
```

---

## MCP / AI agents

This Actor works with the **Apify MCP server**, so an agent can call it directly and reason over the resulting dataset.

Example question to your agent:

> "Find 25 plumbers in Austin, TX on Manta, enrich them with website and email, and return a table sorted by whether they claim their listing."

The agent can call this Actor, read the dataset, and answer — no glue code.

---

## FAQ

**Do I need a proxy?** No. Apify's residential US proxy is configured by default and is the right setting for this Actor. Change it only if you want another country.

**What does the free plan give me?** A 2-result sample per run so you can inspect the schema. Paid plans export everything the search returns.

**How fresh is the data?** Every run collects live. There is no cache and no stale snapshot — re-run for current results.

**Why did my search return fewer rows than I asked for?** Either the market genuinely has fewer matches, or you asked for more than 100 on a single search row (the per-search ceiling). The log states which happened.

**Why is a company missing an email?** Emails are only discoverable when the company publishes a website and lists an address on it. Rows without a website still export with everything else.

**Do I need full company details to get emails?** No. **Lead details (email discovery)** is standalone — it goes straight to the company's website, so you can collect emails without requesting the full profile.

**Why is the industry empty on a search row?** The results page sometimes shows it as unavailable. Enable **Full company details** to fill the industry path on the same row.

**Can I get a company's full profile without searching?** Yes — paste its Manta URL under **Company URLs**.

---

## Support

Open an issue on the Actor's GitHub repository with the run ID, your input JSON, and what you expected. Never include proxy credentials.
