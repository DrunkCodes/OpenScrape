# Working Nomads Real-Time Data

Live remote-job listings from Working Nomads, delivered as structured JSON the second you run it. Search by keyword, category, and location, enrich rows with direct apply links, or refresh job URLs you already have — every record streams to your dataset in real time, with optional webhooks for CRMs, Slack, and automation tools.

> **Free-plan notice:** runs on the Apify free plan receive a 2-result sample per run. Upgrade to a paid Apify plan for full, unlimited data.

## Who it's for

- **Recruiters & sourcing teams** building live pipelines of remote openings by role, skill, or category
- **Job-board operators & aggregators** keeping remote listings fresh without manual copying
- **Career platforms & newsletters** curating remote roles for niche audiences
- **Market researchers** tracking remote-hiring trends across categories and regions
- **Automation builders & AI agents** feeding structured job data into matchers, alerts, and CRMs

## Use cases

1. **Live role sourcing** — pull every new Development, Marketing, or Support opening with company, tags, and apply link.
2. **Skill-based alerts** — search keywords like "python", " HubSpot", or "video editing" and push matches to Slack via webhook.
3. **Listing refresh** — paste job URLs you already store and re-collect them as clean structured rows.
4. **Salary & market research** — export full descriptions across categories for analysis (all listings are remote).
5. **CRM enrichment** — stream new openings straight into your ATS, sheet, or pipeline tool on every run.
6. **Niche curation** — filter by location wording (e.g. "Europe", "Global") to build region-specific feeds.

## Features

| Feature | What you get |
|---|---|
| 💼 Job search (default on) | Keyword + category + location search over the live feed: title, company, category, tags, locations, full description, posting date |
| 🎯 Job details (enrich in place) | Adds each job's direct apply link to the same row. Rows without a resolvable link are still exported — nothing is dropped |
| 🔗 Scrape by URL | Paste Working Nomads job URLs and collect them as structured rows, even if they left the live feed |
| 🔔 Webhooks (JSON + Slack) | Every row is saved to the dataset and optionally pushed to your URL in real time |
| 💰 Pay-per-event ready | One `result` charge per exported row; spending-limit stops are graceful, never errors |
| 🆓 Free-tier gating | Transparent 2-result sample for free plans, full output for paying users |

## Input reference

| Field | Type | Default | Example |
|---|---|---|---|
| `enableJobSearch` | checkbox | `true` | — |
| `jobKeywords` | string list | `["software engineer"]` | `["customer support", "python"]` — empty = browse everything |
| `jobCategories` | string list | `[]` (all) | `["Development", "Marketing", "Design"]` |
| `jobLocation` | text | `""` (all) | `"Europe"`, `"United States"`, `"Global"` |
| `jobsMaxResults` | number | `10` | Max jobs **per keyword** (`50`; `0` = no cap) — each keyword gets its own capped pass |
| `enableJobDetails` | checkbox | `false` | Adds apply links in place; adds a little extra time per record |
| `enableScrapeByUrl` | checkbox | `false` | — |
| `jobUrls` | string list | `[]` | `["https://www.workingnomads.com/job/go/1939844/"]` |
| `webhookUrl` | text | `""` | `https://hooks.slack.com/...` or any HTTPS URL |
| `webhookFormat` | select | `"json"` | `"json"` (full record) or `"slack"` (message) |
| `proxyConfiguration` | proxy | Residential US | Change only for a different country or custom proxies |

Available categories: Administration, Consulting, Customer Success, Design, Development, Education, Finance, Healthcare, Human Resources, Legal, Management, Marketing, Sales, System Administration, Writing.

**First run in seconds:** leave the defaults and click Start — you'll get live software-engineer openings immediately.

## Output reference

One row per job, streamed to the dataset as it is finalized:

| Field | Example |
|---|---|
| `featureType` | `"job_search"`, `"job_details"`, `"scrape_by_url"` |
| `recordType` | `"job"` |
| `jobId` | `"1939844"` |
| `title` | `"Senior Full-stack PHP Developer"` |
| `companyName` | `"Lemon.io"` |
| `category` | `"Development"` |
| `tags` | `["php", "react", "laravel"]` |
| `location` | `"Europe, LATAM, APAC, the U.S., Canada"` |
| `remote` | `true` |
| `jobUrl` | `"https://www.workingnomads.com/job/go/1939844/"` |
| `applyUrl` | Direct application link (when details enabled) |
| `description` | Full plain-text description |
| `postedAt` | `"2026-10-13T10:06:11.000Z"` |
| `detailsFetched` | `true` when the details pass ran on this row |
| `searchQuery` | Keywords recorded as context |
| `source` | `"live_feed"` or `"job_link"` |
| `scrapedAt` | Collection timestamp |

The run summary (counts, enabled features, paywall transparency, spending-limit status) is stored under `OUTPUT` in the key-value store.

## Webhooks

Set `webhookUrl` to receive each record as an additional real-time POST alongside the dataset write:

- **`json`** — the full job record object. Point it at Zapier, Make, your CRM, or a custom URL.
- **`slack`** — a compact message (title, company, category, location, tags, apply link) for Slack incoming webhooks.

Delivery is fire-and-forget: a failing webhook never stops the run or the dataset write.

## MCP / AI-agent usage

Pair this Actor with the [Apify MCP server](https://docs.apify.com/platform/integrations/mcp) so assistants can call it directly. Example prompts:

- *"Find live remote customer-support jobs on Working Nomads and send the top 5 to my webhook."*
- *"Get full details with apply links for these Working Nomads job URLs and summarize the best fit for a Python developer."*
- *"Which remote development jobs were posted this week? Group them by company."*

## FAQ

**Do I need my own proxies?**
No. The Actor runs on Apify residential proxies (US) by default. Override the proxy settings only if you need a different country or your own proxy URLs.

**What does the free trial include?**
Free-plan runs get a 2-result sample with a clear upgrade note. Everything else — fields, webhooks, features — works exactly the same.

**How fresh is the data?**
Every run collects the current live feed, so results reflect what's listed right now. Re-run on a schedule for change tracking.

**Why is a row missing its apply link?**
Some listings don't advertise a separate destination. The row is still exported with everything else — enrichment only adds, never removes.

**How am I charged?**
The Actor charges one `result` event per exported row. `jobsMaxResults` is your cost lever; spending-limit stops finish gracefully with data kept.
