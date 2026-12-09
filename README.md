# OpenScrape

> **113 open-source, real-time web scrapers for the internet's most in-demand sites — built for humans and AI agents.**
>
> Plug in your proxy, pass your search parameters, and extract structured JSON / JSONL from **Google Maps, LinkedIn, Amazon, Indeed, Zillow, Airbnb, Yelp, TikTok, X (Twitter), Reddit, eBay, Walmart, Shopify, Crunchbase, Glassdoor, G2, Trustpilot**, and **96+ more platforms** — via one unified CLI or built-in MCP server.

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Scrapers](https://img.shields.io/badge/Scrapers-113%2B-blue.svg)](#complete-scraper-directory)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933.svg)](https://nodejs.org/)
[![MCP Ready](https://img.shields.io/badge/MCP-Ready-purple.svg)](#ai-agent--mcp-server-setup)
[![BYO Proxy](https://img.shields.io/badge/Proxy-Bring%20Your%20Own-orange.svg)](#bring-your-own-proxy)

---

## Why OpenScrape?

Most open-source scraper repositories cover **one** website and break when you try to wire them into an AI agent or automated pipeline.

**OpenScrape** is a single, Apache-2.0-licensed monorepo giving away **113 production TypeScript scrapers** across **9 major categories** with:

- **One Unified CLI** — `openscrape list`, `openscrape search`, `openscrape schema <slug>`, and `openscrape run <slug>`
- **Built-In MCP Server (Zero Dependencies)** — Connect Claude, Cursor, Antigravity, Windsurf, or any MCP client in 10 seconds
- **Machine-Readable Catalog & JSON Schemas** — `catalog.json`, `AGENTS.md`, and `SKILL.md` so AI agents can discover any scraper, inspect its exact input schema, and run it autonomously
- **Bring Your Own Proxy (BYO Proxy)** — Works with *any* HTTP/HTTPS/SOCKS residential or datacenter proxy (DataImpulse, Bright Data, Oxylabs, Smartproxy, IPRoyal, etc.) via a single `PROXY_URL` or `--proxy` flag
- **Mostly Pure HTTP (Fast & Cheap)** — ~85% of scrapers use fast HTTP/TLS extraction without spinning up a headless browser
- **Zero Platform Lock-In** — Runs 100% locally on Node.js 18+ (and still ships with `Dockerfile` + `.actor/input_schema.json` if you prefer containerized runs)

---

## 30-Second Quickstart

### 1. Clone & Configure Your Proxy
```bash
git clone https://github.com/DrunkCodes/OpenScrape.git
cd OpenScrape
cp .env.example .env
# Edit .env and set PROXY_URL=http://username:password@proxy-host:port
```

### 2. Discover Scrapers & Inspect Input Schema
```bash
# List all 113 scrapers
node packages/cli/bin/openscrape.mjs list

# Search by site, industry, or data type
node packages/cli/bin/openscrape.mjs search "real estate"
node packages/cli/bin/openscrape.mjs list --category jobs

# Print the exact JSON Schema for any scraper
node packages/cli/bin/openscrape.mjs schema google-maps
```

### 3. Plug In Parameters & Scrape!
```bash
node packages/cli/bin/openscrape.mjs run google-maps \
  --proxy "http://user:pass@proxy-host:10000" \
  --country us \
  --input '{"enableSearch":true,"searchTasks":[{"query":"dentists","location":"Austin, TX"}],"placesPerQuery":20}' \
  --out dentists.json
```

> **Tip:** On the first run of any scraper, the CLI automatically runs `npm install` inside that scraper's folder so you only download dependencies for the scrapers you actually use. Omit `--out` to stream JSON directly to stdout, or use `--out results.jsonl` for JSON Lines.

---

## AI Agent & MCP Server Setup

OpenScrape ships with a zero-dependency **Model Context Protocol (MCP)** server at [`packages/mcp/bin/openscrape-mcp.mjs`](packages/mcp/bin/openscrape-mcp.mjs).

Add this to your **Claude Desktop**, **Claude Code**, **Cursor**, **Windsurf**, or **Antigravity** MCP config:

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

Your agent immediately gets three tools:
1. **`list_scrapers`** — Search or filter all 113 scrapers by category or keyword
2. **`get_scraper_schema`** — Read the exact JSON Schema, defaults, and required parameters before running
3. **`run_scraper`** — Execute the scraper with your proxy and return structured JSON records directly into context

For coding agents working directly in the repo, see [`AGENTS.md`](AGENTS.md), [`SKILL.md`](SKILL.md), and [`catalog.json`](catalog.json).

---

## Bring Your Own Proxy

Pass your proxy in whichever way fits your workflow:

| Method | Example |
| :--- | :--- |
| **CLI flag** | `--proxy "http://user:pass@host:port" --country us` |
| **Single env var** | `PROXY_URL=http://user:pass@host:port` in `.env` |
| **Split env vars** | `PROXY_HOST`, `PROXY_PORT`, `PROXY_USERNAME`, `PROXY_PASSWORD`, `PROXY_COUNTRY` in `.env` |
| **No proxy (testing)** | `--no-proxy` (works on lighter targets; residential proxies recommended for major sites) |

---

## Categories Overview

- 📍 [**Local & Business Directories**](#directories) (24 scrapers) — Maps, local business listings, reviews, and B2B/B2C yellow-page directories worldwide.
- 💼 [**Jobs & Recruiting**](#jobs) (21 scrapers) — Job boards, remote work platforms, ATS boards (Greenhouse, Lever), and career portals.
- 🛒 [**E-Commerce & Marketplaces**](#ecommerce) (22 scrapers) — Retail giants, resale/secondhand fashion marketplaces, classifieds, and Shopify stores.
- 💬 [**Social & Community**](#social) (17 scrapers) — Real-time posts, creators, comments, sentiment, lead intent, and keyword monitoring across X, Reddit, TikTok, and LinkedIn.
- 🏢 [**B2B, Tech & Finance**](#b2b-finance) (11 scrapers) — Company registries, SaaS reviews, startup databases, crypto, prediction markets, and app store charts.
- 🛠️ [**Home Services & Trades**](#home-services) (6 scrapers) — Contractors, pros, home improvement directories, and service marketplaces.
- ✈️ [**Travel & Hospitality**](#travel) (5 scrapers) — Hotels, vacation rentals, restaurants, reservations, and travel reviews.
- 🩺 [**Healthcare & Legal**](#healthcare-legal) (4 scrapers) — Doctors, therapists, attorneys, ratings, and practice directories.
- 🏠 [**Real Estate**](#real-estate) (3 scrapers) — Homes for sale, rentals, agents, and property market data.

---

## Complete Scraper Directory

<a id="directories"></a>
### 📍 Local & Business Directories (24)

> Maps, local business listings, reviews, and B2B/B2C yellow-page directories worldwide.

| Platform | CLI / MCP Slug | Engine | What It Scrapes |
| :--- | :--- | :---: | :--- |
| [**Apple Maps**](scrapers/directories/apple-maps) | `apple-maps` | `HTTP` | Real-time scraper for Apple Maps and Apple Business Connect local places: search by keyword & location, nearby discovery, place details, reviews, ratings, hours, website, email & social discovery, and real-time streaming. |
| [**BBB (Better Business Bureau)**](scrapers/directories/bbb) | `bbb` | `Playwright` | Live BBB (Better Business Bureau) trust-directory intelligence: business search, full profiles, accreditation status, complaint counts, ratings, and contact details. Structured JSON streamed to your dataset in real time. |
| [**Bing Maps**](scrapers/directories/bing-maps) | `bing-maps` | `HTTP` | Real-time scraper for Bing Maps local business data: multi-city keyword search, nearby discovery, place details, email discovery, and real-time JSON streaming. |
| [**Brownbook**](scrapers/directories/brownbook) | `brownbook` | `HTTP` | Real-time scraper for Brownbook: worldwide business directory data by keyword and location, full company profiles, reviews, and lead enrichment with emails and social profiles. Structured JSON streamed to your dataset in real time. |
| [**Chamber Of Commerce**](scrapers/directories/chamber-of-commerce) | `chamber-of-commerce` | `HTTP` | Real-time scraper for Chamber of Commerce directory data: business search by keyword and place, full listing details, and enriched lead contacts (phones, websites, emails). Structured JSON streamed to your dataset in real time. |
| [**Citysearch**](scrapers/directories/citysearch) | `citysearch` | `HTTP` | Live Citysearch business directory intelligence: keyword + city search across US local businesses, full listing details, reviews, and lead enrichment (phones, websites, emails, social). Structured JSON streamed to your dataset in real time. |
| [**Europages**](scrapers/directories/europages) | `europages` | `HTTP` | Live Europages supplier intelligence: search Europe's B2B marketplace by product or service and market, then enrich every company with its website, phone, address and product categories. Structured JSON streamed to your dataset in real time. |
| [**Ezlocal**](scrapers/directories/ezlocal) | `ezlocal` | `HTTP` | Real-time scraper for EZlocal: US local business directory data by keyword and market, full business details, reviews, and lead enrichment with websites, emails, and social profiles. Structured JSON streamed to your dataset in real time. |
| [**Foursquare**](scrapers/directories/foursquare) | `foursquare` | `HTTP` | Live Foursquare place intelligence: keyword and location search, nearby discovery, full place profiles, ratings, reviews, opening hours, website, email, phone and social details. Structured JSON streamed to your dataset in real time. |
| [**Gelbe Seiten**](scrapers/directories/gelbe-seiten) | `gelbe-seiten` | `HTTP` | Real-time scraper for Gelbe Seiten: German business directory data by city and category, full listing details, reviews, and lead enrichment. Structured JSON streamed to your dataset in real time. |
| [**Google Maps**](scrapers/directories/google-maps) | `google-maps` | `HTTP` | Real-time scraper for Google Maps business data: search, nearby discovery, place details, reviews, and lead generation. |
| [**Hotfrog**](scrapers/directories/hotfrog) | `hotfrog` | `HTTP` | Real-time scraper for Hotfrog business directory data: keyword + location search, profile scraping, and lead details. Structured JSON streamed to your dataset in real time. |
| [**Local**](scrapers/directories/local) | `local` | `HTTP` | Live Local.com review intelligence: site search, category top picks, expert product reviews, and in-depth buying guides. Structured JSON streamed to your dataset in real time. |
| [**Manta**](scrapers/directories/manta) | `manta` | `HTTP` | Real-time scraper for Manta: US business directory data by keyword and market, full company details, and lead enrichment with websites, emails, and social profiles. Structured JSON streamed to your dataset in real time. |
| [**MapQuest**](scrapers/directories/mapquest) | `mapquest` | `HTTP` | Real-time scraper for MapQuest local business data: multi-city keyword search, nearby discovery, place details, email discovery, and real-time JSON streaming. |
| [**Merchantcircle**](scrapers/directories/merchantcircle) | `merchantcircle` | `HTTP` | Live MerchantCircle local business intelligence: business search by keyword and location, full business profiles, customer reviews, and lead enrichment. Structured JSON streamed to your dataset in real time. |
| [**PagesJaunes**](scrapers/directories/pagesjaunes) | `pagesjaunes` | `Playwright` | Live PagesJaunes business directory intelligence: professional search across France, full listing details, reviews, and lead enrichment (phones, websites, emails). Structured JSON streamed to your dataset in real time. |
| [**Superpages**](scrapers/directories/superpages) | `superpages` | `HTTP` | Live Superpages business directory intelligence: keyword + city search across US local businesses, full listing details, reviews, and lead enrichment (phones, websites, emails, social). Structured JSON streamed to your dataset in real time. |
| [**Thomson Local**](scrapers/directories/thomson-local) | `thomson-local` | `HTTP` | Live Thomson Local UK business directory intelligence: keyword + location search, full business details, lead enrichment with websites and emails. Structured JSON streamed to your dataset in real time. |
| [**TrueLocal**](scrapers/directories/truelocal) | `truelocal` | `Playwright` | Real-time scraper for TrueLocal: Australian business directory data by keyword and location, full profile details, and reviews. Structured JSON streamed to your dataset in real time. |
| [**Yell**](scrapers/directories/yell) | `yell` | `Playwright` | Live Yell business directory intelligence for the UK: keyword + location search, full listing details, ratings and reviews, and lead enrichment (websites, emails, socials). Structured JSON streamed to your dataset in real time. |
| [**Yellow Pages Canada**](scrapers/directories/yellow-pages-ca) | `yellow-pages-ca` | `HTTP` | Live Yellow Pages Canada business directory intelligence: keyword + location search across Canadian cities, full listing details, public reviews, and lead enrichment (phones, websites, emails, social). Structured JSON streamed to your dataset in real time. |
| [**YellowPages US**](scrapers/directories/yellow-pages-us) | `yellow-pages-us` | `HTTP` | Live YellowPages business directory intelligence: keyword + city search across US local businesses, full listing details, reviews, and lead enrichment (phones, websites, emails, social). Structured JSON streamed to your dataset in real time. |
| [**Yelp**](scrapers/directories/yelp) | `yelp` | `Playwright` | Real-time scraper for real-time Yelp business data: search, details, reviews, photos, category browse, events, and URL scraping with contact enrichment. |

<a id="jobs"></a>
### 💼 Jobs & Recruiting (21)

> Job boards, remote work platforms, ATS boards (Greenhouse, Lever), and career portals.

| Platform | CLI / MCP Slug | Engine | What It Scrapes |
| :--- | :--- | :---: | :--- |
| [**CWJobs**](scrapers/jobs/cwjobs) | `cwjobs` | `HTTP` | Collect live CWJobs UK tech job listings in real time: keyword search, company jobs, full job details, and direct URL lookup. Structured JSON streamed to your dataset. |
| [**eFinancialCareers**](scrapers/jobs/efinancialcareers) | `efinancialcareers` | `HTTP` | Live eFinancialCareers finance job intelligence: keyword job search across the UK and US, full job details, company hiring activity, and URL collection. Structured JSON streamed to your dataset in real time. |
| [**Glassdoor Jobs**](scrapers/jobs/glassdoor-jobs) | `glassdoor-jobs` | `HTTP` | Real-time scraper for Glassdoor job listings: keyword search, rich filters, company ratings, salary signals, and optional full descriptions. Structured JSON in real time. |
| [**Google Jobs**](scrapers/jobs/google-jobs) | `google-jobs` | `Playwright` | Real-time scraper for Google Jobs and Google Careers real-time data collection. |
| [**Greenhouse Boards**](scrapers/jobs/greenhouse-boards) | `greenhouse-boards` | `HTTP` | Live Greenhouse boards job intelligence: company board listings, keyword search, full job descriptions, departments, offices, and direct job links. Structured JSON streamed to your dataset. |
| [**Guardian Jobs**](scrapers/jobs/guardian-jobs) | `guardian-jobs` | `HTTP` | Collect live Guardian Jobs listings in real time: keyword search, company jobs, full job details, and direct URL lookup. Structured JSON streamed to your dataset. |
| [**Himalayas**](scrapers/jobs/himalayas) | `himalayas` | `HTTP` | Collect live Himalayas remote job listings in real time: keyword search, full feed browse, company jobs, and direct URL lookup. Structured JSON streamed to your dataset. |
| [**Indeed**](scrapers/jobs/indeed) | `indeed` | `HTTP` | Real-time scraper for fast, lightweight Indeed job data: keyword search, filters, and URL scraping. No browser. |
| [**Job Bank Canada**](scrapers/jobs/job-bank-canada) | `job-bank-canada` | `HTTP` | Collect live Job Bank Canada listings in real time: keyword search, employer watchlists, full job details, and direct URL lookup. Structured JSON streamed to your dataset. |
| [**Jobserve**](scrapers/jobs/jobserve) | `jobserve` | `HTTP` | Live JobServe job market intelligence: keyword job search across the UK and US, full job details, company hiring activity, and URL collection. Structured JSON streamed to your dataset in real time. |
| [**Lever Boards**](scrapers/jobs/lever-boards) | `lever-boards` | `HTTP` | Live Lever boards job intelligence: company board listings, keyword search, full job descriptions, departments, workplace types, and direct job links. Structured JSON streamed to your dataset. |
| [**LinkedIn Jobs**](scrapers/jobs/linkedin-jobs) | `linkedin-jobs` | `HTTP` | Real-time scraper for fast, lightweight LinkedIn job scraping. No browser. |
| [**Reed Jobs**](scrapers/jobs/reed-jobs) | `reed-jobs` | `HTTP` | Real-time scraper for fast, lightweight Reed.co.uk job data: keyword search, filters, company profiles, and URL scraping. No browser. |
| [**Remote OK**](scrapers/jobs/remoteok) | `remoteok` | `HTTP` | Real-time scraper for fast Remote OK job listings: keyword search, tags, filters, job links, and real-time dataset streaming. |
| [**Seek Jobs**](scrapers/jobs/seek-jobs) | `seek-jobs` | `HTTP` | Real-time scraper for Seek job data at scale: keyword search, filters, company jobs, job links, streaming dataset output, and optional webhooks. |
| [**Talent**](scrapers/jobs/talent) | `talent` | `HTTP` | Collect live Talent.com job listings in real time: keyword search, company jobs, full job details, and direct URL lookup. Structured JSON streamed to your dataset. |
| [**We Work Remotely**](scrapers/jobs/we-work-remotely) | `we-work-remotely` | `HTTP` | We Work Remotely real-time job data: remote job search by keyword and category, full descriptions, company details, and direct job links. Structured JSON streamed to your dataset. |
| [**Wellfound**](scrapers/jobs/wellfound) | `wellfound` | `HTTP` | Real-time scraper for Wellfound (AngelList) real-time startup data: jobs feed, company profiles, people profiles, and enriched lead details. Structured JSON streamed to your dataset. |
| [**Work At A Startup**](scrapers/jobs/work-at-a-startup) | `work-at-a-startup` | `HTTP` | Real-time scraper for Work at a Startup (Y Combinator) real-time data: startup jobs, company profiles, and enriched lead details. Structured JSON streamed to your dataset. |
| [**Working Nomads**](scrapers/jobs/working-nomads) | `working-nomads` | `HTTP` | Real-time scraper for Working Nomads live remote-job data: keyword search, category browse, job details, and scrape-by-URL. Structured JSON streamed to your dataset. |
| [**Ziprecruiter**](scrapers/jobs/ziprecruiter) | `ziprecruiter` | `HTTP` | Real-time scraper for fast, lightweight ZipRecruiter job data: keyword search, filters, and URL scraping. No browser. |

<a id="ecommerce"></a>
### 🛒 E-Commerce & Marketplaces (22)

> Retail giants, resale/secondhand fashion marketplaces, classifieds, and Shopify stores.

| Platform | CLI / MCP Slug | Engine | What It Scrapes |
| :--- | :--- | :---: | :--- |
| [**Amazon**](scrapers/ecommerce/amazon) | `amazon` | `Playwright` | Real-time scraper for real-time Amazon data: search, product details, offers, reviews, deals, best sellers, and URL scraping. |
| [**Amazon Sellers**](scrapers/ecommerce/amazon-sellers) | `amazon-sellers` | `HTTP` | Real-time scraper for Amazon marketplace seller data: keyword search, best sellers, new releases, trending discovery, seller profiles, contact details, and lead generation. |
| [**Depop**](scrapers/ecommerce/depop) | `depop` | `Playwright` | Collect live Depop fashion resale data: listing search, product details, seller shops, sold history, profiles, trending, and URL collection. Structured JSON streamed to your dataset. |
| [**eBay**](scrapers/ecommerce/ebay) | `ebay` | `HTTP` | Real-time scraper for real-time eBay data via pure HTTP (no browser): product search, details, sellers, deals, and more. |
| [**Etsy**](scrapers/ecommerce/etsy) | `etsy` | `HTTP` | Live Etsy resale intelligence: vintage listing discovery, shop inventory, seller profiles, sold history, and real-time alerts streamed to your dataset. |
| [**Grailed**](scrapers/ecommerce/grailed) | `grailed` | `HTTP` | Live Grailed resale market intelligence: listing search, full-details enrichment, seller closets, profiles, sold comps, and URL collection. Checkbox features — enable only what you need. Structured JSON streamed to your dataset in real time. |
| [**Kijiji**](scrapers/ecommerce/kijiji) | `kijiji` | `HTTP` | Live Kijiji resale market intelligence: thrift & vintage listing search, full product details, seller inventory, seller profiles, sold comps, and URL collection. Structured JSON streamed to your dataset in real time. |
| [**Kleinanzeigen**](scrapers/ecommerce/kleinanzeigen) | `kleinanzeigen` | `HTTP` | Live Kleinanzeigen resale market intelligence: thrift & vintage listing search, full product details, seller inventory, seller profiles, sold comps, and URL collection. Structured JSON streamed to your dataset in real time. |
| [**Leboncoin**](scrapers/ecommerce/leboncoin) | `leboncoin` | `HTTP` | Live Leboncoin classifieds market intelligence: ad search across 60+ French categories, full ad details, pro store inventory, seller profiles, price-history watchlists, and URL collection. Structured JSON streamed to your dataset in real time. |
| [**Mercari**](scrapers/ecommerce/mercari) | `mercari` | `HTTP` | Mercari Real-Time Data — live resale market intelligence for thrift, vintage, and streetwear resellers. Listing search, full details enrichment, closet listings, seller profiles, sold comps, and URL collection. Structured JSON streamed to your dataset. |
| [**OfferUp**](scrapers/ecommerce/offerup) | `offerup` | `HTTP` | Live OfferUp resale market intelligence: thrift & vintage listing search, full item details, seller inventory, seller profiles, sold comps, and URL collection. Structured JSON streamed to your dataset in real time. |
| [**Poshmark**](scrapers/ecommerce/poshmark) | `poshmark` | `HTTP` | Live Poshmark resale market intelligence: thrift & vintage listing search, full product details, closet inventory, seller profiles, sold comps, and URL collection. Structured JSON streamed to your dataset in real time. |
| [**ShopGoodwill**](scrapers/ecommerce/shopgoodwill) | `shopgoodwill` | `HTTP` | Live ShopGoodwill thrift & resale intelligence: keyword search, listing details, closet inventory, seller profiles, sold comps, and URL collection. Structured JSON streamed to your dataset in real time. |
| [**Shopify**](scrapers/ecommerce/shopify) | `shopify` | `HTTP` | Real-time scraper for Shopify e-commerce store discovery: niche browsing, keyword search, store direct lookups, contact details, socials, theme, and apps. Structured JSON streamed to your dataset in real time. |
| [**StockX**](scrapers/ecommerce/stockx) | `stockx` | `Playwright` | Live StockX resale market intelligence: sneaker and streetwear listing search, full product details, brand inventory, market comps, and URL collection. Structured JSON streamed to your dataset in real time. |
| [**TheRealReal**](scrapers/ecommerce/therealreal) | `therealreal` | `HTTP` | Live TheRealReal luxury resale market intelligence: authenticated designer listing search, full product details, brand/designer inventory, designer profiles, sold comps, and URL collection. Structured JSON streamed to your dataset in real time. |
| [**ThredUp**](scrapers/ecommerce/thredup) | `thredup` | `HTTP` | Live ThredUp resale intelligence: search listings by keyword for price, brand, size, condition, discount and demand signals, plus full details, seller shop inventory and sold comps. Luxury finds are tagged, never filtered, so 1,000 records stay 1,000. Slack webhooks. Free trial: 2 results. |
| [**Vestiaire Collective**](scrapers/ecommerce/vestiaire-collective) | `vestiaire-collective` | `Playwright` | Live Vestiaire Collective resale market intelligence: designer listing search, full product details, seller inventory, seller profiles, sell-through stats, and URL collection. Checkbox features — enable only what you need. Structured JSON streamed to your dataset in real time. |
| [**Vinted**](scrapers/ecommerce/vinted) | `vinted` | `HTTP` | Live Vinted resale market intelligence: thrift & vintage listing search, full product details, member wardrobe inventory, seller profiles, sold comps, and URL collection. Structured JSON streamed to your dataset in real time. |
| [**Wallapop**](scrapers/ecommerce/wallapop) | `wallapop` | `HTTP` | Live Wallapop resale market intelligence: thrift & vintage listing search, full product details, closet inventory, seller profiles, sold comps, and URL collection. Structured JSON streamed to your dataset in real time. |
| [**Walmart**](scrapers/ecommerce/walmart) | `walmart` | `Playwright` | Real-time scraper for real-time Walmart data: rich product search, ultra-detailed PDP specs, reviews with photos, deals/rollbacks, best sellers, category browse, and URL scraping. Extremely rich data points for pricing, availability, and catalog use cases. |
| [**Wayfair**](scrapers/ecommerce/wayfair) | `wayfair` | `Playwright` | Real-time scraper for real-time Wayfair data: rich product search, details (specs, dimensions, variants, verified), reviews, deals, category browse, media. US + other marketplaces. |

<a id="social"></a>
### 💬 Social & Community (17)

> Real-time posts, creators, comments, sentiment, lead intent, and keyword monitoring across X, Reddit, TikTok, and LinkedIn.

| Platform | CLI / MCP Slug | Engine | What It Scrapes |
| :--- | :--- | :---: | :--- |
| [**LinkedIn**](scrapers/social/linkedin) | `linkedin` | `HTTP` | Real-time scraper for fast, lightweight LinkedIn data: jobs, people profiles, companies, posts, and search. No browser. |
| [**LinkedIn People Search**](scrapers/social/linkedin-people-search) | `linkedin-people-search` | `HTTP` | Real-time scraper for fast, lightweight LinkedIn people search. Structured profiles for recruiting, sales, and AI pipelines. |
| [**LinkedIn Posts Search**](scrapers/social/linkedin-posts-search) | `linkedin-posts-search` | `HTTP` | Real-time scraper for fast, lightweight LinkedIn post search and scraping. No browser. |
| [**Reddit**](scrapers/social/reddit) | `reddit` | `HTTP` | Real-time scraper for real-time Reddit data: posts, comments, search, users, subreddits, trending, and keyword monitoring. |
| [**Reddit Keyword Monitor And Brand Alerts**](scrapers/social/reddit-keyword-monitor-and-brand-alerts) | `reddit-keyword-monitor-and-brand-alerts` | `HTTP` | Real-time scraper for scheduled Reddit keyword and brand monitoring with incremental dedupe and webhook alerts. |
| [**Reddit Lead And Intent Finder**](scrapers/social/reddit-lead-and-intent-finder) | `reddit-lead-and-intent-finder` | `HTTP` | scraper that finds Reddit users actively expressing buying or help intent — warm leads with matched intent, topic, and a relevance score. |
| [**Reddit Sentiment And Trend Tracker**](scrapers/social/reddit-sentiment-and-trend-tracker) | `reddit-sentiment-and-trend-tracker` | `HTTP` | scraper that tracks Reddit mention volume and sentiment over time for stocks, brands, products, and topics. |
| [**TikTok**](scrapers/social/tiktok) | `tiktok` | `Playwright` | Collect live TikTok videos, creators, hashtags, sounds, suggestions, and comments as structured JSON. Streamed to dataset with optional webhooks. |
| [**TikTok Comments**](scrapers/social/tiktok-comments) | `tiktok-comments` | `Playwright` | Scrape TikTok comments by keyword or video URL, with optional commenter profile enrichment. Lightweight, reuses the TikTok Real-Time Data scraping engine. |
| [**TikTok Creator Search**](scrapers/social/tiktok-creator-search) | `tiktok-creator-search` | `Playwright` | Find TikTok creators by keyword or look up profiles by username/URL, with optional recent videos and full enrichment. Streamed to dataset with optional webhook. |
| [**TikTok Search**](scrapers/social/tiktok-search) | `tiktok-search` | `Playwright` | Search TikTok by keyword or hashtag and collect videos with full engagement (plays, likes, comments, shares, music, author). Fast, lightweight, and reliable. |
| [**X Content Publisher**](scrapers/social/x-content-publisher) | `x-content-publisher` | `HTTP` | Real-time scraper for publishing and managing content on X (Twitter): posts, replies, quotes, engagement, profile, lists, and communities. |
| [**X Followers & Following**](scrapers/social/x-followers-and-following) | `x-followers-and-following` | `HTTP` | scraper that exports the followers and following of X (Twitter) accounts as clean, flat JSON. |
| [**X Keyword Monitor**](scrapers/social/x-keyword-monitor) | `x-keyword-monitor` | `HTTP` | scraper that monitors X (Twitter) for keywords, hashtags, cashtags, and mentions and returns only tweets that are new since the previous scheduled run. |
| [**X Lead & Intent Finder**](scrapers/social/x-lead-intent-finder) | `x-lead-intent-finder` | `HTTP` | scraper that turns X (Twitter) into a warm, scored lead pipeline by scanning tweets, replies, and bios for real buying/help intent about a product or category. |
| [**X Lists Manager**](scrapers/social/x-lists-manager) | `x-lists-manager` | `HTTP` | Real-time scraper for reading and managing X (Twitter) Lists: list details, tweets, members, followers, plus create/add/remove members and update/delete. |
| [**X (Twitter)**](scrapers/social/x-twitter) | `x-twitter` | `HTTP` | Real-time scraper for real-time X (Twitter) data: search, profiles, tweets, engagement, lists, communities, and more. |

<a id="b2b-finance"></a>
### 🏢 B2B, Tech & Finance (11)

> Company registries, SaaS reviews, startup databases, crypto, prediction markets, and app store charts.

| Platform | CLI / MCP Slug | Engine | What It Scrapes |
| :--- | :--- | :---: | :--- |
| [**Clutch**](scrapers/b2b-finance/clutch) | `clutch` | `HTTP` | Real-time scraper for Clutch: B2B agencies and vendors by service and market, full company profiles with hourly rates and team size, published client reviews, and lead enrichment with websites, emails, and social profiles. Structured JSON streamed to your dataset in real time. |
| [**CoinGecko**](scrapers/b2b-finance/coingecko) | `coingecko` | `HTTP` | Live CoinGecko crypto market intelligence: top coins by market cap, coin search, full coin details, trending coins, and exchange rankings. Structured JSON streamed to your dataset in real time. |
| [**Companies House**](scrapers/b2b-finance/companies-house) | `companies-house` | `HTTP` | Live United Kingdom company intelligence: company search, full company profiles, officers & directors, filing history, charges, insolvency cases, ownership, and lead contact details. Structured JSON streamed to your dataset in real time. |
| [**Crunchbase**](scrapers/b2b-finance/crunchbase) | `crunchbase` | `HTTP` | Real-time scraper for Crunchbase funding news: recently funded companies, startup news, keyword/investor/company search, and contact enrichment. |
| [**G2**](scrapers/b2b-finance/g2) | `g2` | `HTTP` | Live G2 SaaS review directory intelligence: software search by keyword and category, full product profiles, website and pricing details, customer reviews, and alternatives. Structured JSON streamed to your dataset in real time. |
| [**Google Play Charts**](scrapers/b2b-finance/google-play-charts) | `google-play-charts` | `HTTP` | Live Google Play app intelligence: app search, top charts, full app details, developer inventory, similar apps, reviews, and URL collection. Structured JSON streamed to your dataset in real time. |
| [**OpenCorporates**](scrapers/b2b-finance/opencorporates) | `opencorporates` | `HTTP` | Live global company intelligence: company search across 140+ jurisdictions, full company profiles, officers & directors, ownership and control records, filing history, and lead contact details. Structured JSON streamed to your dataset in real time. |
| [**Polymarket**](scrapers/b2b-finance/polymarket) | `polymarket` | `HTTP` | Live Polymarket prediction-market intelligence: market search, event details, live trades, order-book snapshots, wallet activity, positions, and trader profiles. Structured JSON streamed to your dataset in real time. |
| [**Product Hunt**](scrapers/b2b-finance/product-hunt) | `product-hunt` | `HTTP` | Real-time scraper for Product Hunt real-time launch data: top launches, keyword search, category discovery, full product details, and maker lead details. Structured JSON streamed to your dataset in real time. |
| [**Techcrunch**](scrapers/b2b-finance/techcrunch) | `techcrunch` | `HTTP` | scraper that turns TechCrunch funding coverage into structured startup leads: company, round, amount, stage, investors, plus website, email, phone and socials for each company. |
| [**Trustpilot**](scrapers/b2b-finance/trustpilot) | `trustpilot` | `Playwright` | Real-time scraper for Trustpilot company intelligence: company search, category browse, full company profiles, customer reviews, and lead contacts. Structured JSON streamed to your dataset in real time. |

<a id="home-services"></a>
### 🛠️ Home Services & Trades (6)

> Contractors, pros, home improvement directories, and service marketplaces.

| Platform | CLI / MCP Slug | Engine | What It Scrapes |
| :--- | :--- | :---: | :--- |
| [**Angi**](scrapers/home-services/angi) | `angi` | `HTTP` | Real-time scraper for Angi: US home-service pro search by trade and market, full profile details, ratings and reviews, and lead enrichment with websites, emails, phones, and social profiles. Structured JSON streamed to your dataset in real time. |
| [**Bark**](scrapers/home-services/bark) | `bark` | `HTTP` | Real-time scraper for Bark.com: local service professionals by category and city, full profile details, and lead enrichment with websites, emails, and social profiles. Structured JSON streamed to your dataset in real time. |
| [**Checkatrade**](scrapers/home-services/checkatrade) | `checkatrade` | `HTTP` | Real-time scraper for Checkatrade trade data: multi-trade, multi-area search, full profile details, and lead enrichment. Structured JSON streamed to your dataset in real time. |
| [**HomeAdvisor**](scrapers/home-services/home-advisor) | `home-advisor` | `HTTP` | Real-time scraper for HomeAdvisor / Angi home-service pro data: multi-city category search, profile scraping, and lead details. Structured JSON streamed to your dataset in real time. |
| [**Houzz**](scrapers/home-services/houzz) | `houzz` | `HTTP` | Real-time scraper for Houzz professional directory data: category + location search, professional profiles, reviews, and lead enrichment. Structured JSON streamed to your dataset in real time. |
| [**Thumbtack**](scrapers/home-services/thumbtack) | `thumbtack` | `HTTP` | Live Thumbtack service-pro lead data: category + city pro search, full pro profiles, ratings, service lists, starting prices, and contact details (phone, website, email, socials). Structured JSON streamed to your dataset in real time. |

<a id="travel"></a>
### ✈️ Travel & Hospitality (5)

> Hotels, vacation rentals, restaurants, reservations, and travel reviews.

| Platform | CLI / MCP Slug | Engine | What It Scrapes |
| :--- | :--- | :---: | :--- |
| [**Airbnb**](scrapers/travel/airbnb) | `airbnb` | `HTTP` | Real-time scraper for Airbnb market data: listing discovery by market, host/portfolio aggregation, and listing URL enrichment, streamed to the dataset as clean JSON. |
| [**Booking**](scrapers/travel/booking) | `booking` | `HTTP` | Real-time scraper for Booking.com property data: multi-destination property discovery, rich market intelligence, filters and real-time dataset/webhook delivery. |
| [**OpenTable**](scrapers/travel/open-table) | `open-table` | `Playwright` | Real-time scraper for OpenTable restaurant data: multi-market discovery, full restaurant profiles, optional lead-details enrichment (website, email, socials), and real-time dataset streaming with optional webhooks. |
| [**Resy**](scrapers/travel/resy) | `resy` | `HTTP` | Real-time scraper for Resy restaurant data: multi-market venue discovery, full venue profiles, cuisines, price tiers, ratings, neighborhood and coordinate data, lead filters, and real-time dataset streaming with optional webhooks. |
| [**Tripadvisor**](scrapers/travel/tripadvisor) | `tripadvisor` | `HTTP` | Real-time scraper for Tripadvisor business data: restaurant, hotel and attraction leads, place details, reviews, contact emails, and real-time webhook delivery. |

<a id="healthcare-legal"></a>
### 🩺 Healthcare & Legal (4)

> Doctors, therapists, attorneys, ratings, and practice directories.

| Platform | CLI / MCP Slug | Engine | What It Scrapes |
| :--- | :--- | :---: | :--- |
| [**Avvo**](scrapers/healthcare-legal/avvo) | `avvo` | `HTTP` | Real-time scraper for Avvo lawyer directory data: practice-area search, profile details, and lead enrichment. |
| [**Findlaw**](scrapers/healthcare-legal/findlaw) | `findlaw` | `HTTP` | Real-time scraper for FindLaw attorney & law-firm directory data: search, profile details, lead enrichment, and lead generation. |
| [**Healthgrades**](scrapers/healthcare-legal/healthgrades) | `healthgrades` | `HTTP` | Real-time scraper for Healthgrades provider data: keyword + location search, provider profiles, contact details, and lead enrichment. Structured JSON streamed to your dataset in real time. |
| [**Psychology Today**](scrapers/healthcare-legal/psychology-today) | `psychology-today` | `HTTP` | Real-time scraper for Psychology Today: therapist & psychiatrist directory data by location, profile details, and lead enrichment. Structured JSON streamed to your dataset in real time. |

<a id="real-estate"></a>
### 🏠 Real Estate (3)

> Homes for sale, rentals, agents, and property market data.

| Platform | CLI / MCP Slug | Engine | What It Scrapes |
| :--- | :--- | :---: | :--- |
| [**Realtor.com**](scrapers/real-estate/realtor) | `realtor` | `Playwright` | Real-time web scraper for Realtor.com. |
| [**Redfin**](scrapers/real-estate/redfin) | `redfin` | `HTTP` | Real-time scraper for Redfin real estate data: listing search with filters and agent lead details, streamed to your dataset in real time. |
| [**Zillow**](scrapers/real-estate/zillow) | `zillow` | `HTTP` | Real-time scraper for Zillow real-time property and lead data: multi-location search, full property details, lead details, agent profiles, and URL collection. Structured JSON streamed to your dataset. |


---

## Project Structure

```text
OpenScrape/
├── packages/
│   ├── cli/                 # Unified CLI (list, search, info, schema, run)
│   └── mcp/                 # Zero-dependency stdio MCP server for AI agents
├── scrapers/
│   ├── directories/         # 24 local & business directory scrapers
│   ├── ecommerce/           # 22 e-commerce, retail & resale marketplace scrapers
│   ├── jobs/                # 21 job board & ATS scrapers
│   ├── social/              # 17 social media, monitor & intent scrapers
│   ├── b2b-finance/         # 11 B2B, company registry, SaaS & finance scrapers
│   ├── home-services/       # 6 home services & trades scrapers
│   ├── travel/              # 5 travel, hotels & dining scrapers
│   ├── healthcare-legal/    # 4 doctor, therapist & attorney directory scrapers
│   └── real-estate/         # 3 real estate scrapers (Zillow, Redfin, Realtor)
├── scripts/
│   ├── generate-catalog.mjs # Rebuilds catalog.json from all scraper schemas
│   ├── generate-readme.mjs  # Rebuilds README scraper tables from catalog.json
│   └── secret-scan.mjs      # Verifies zero credentials/secrets before commits
├── catalog.json             # Machine-readable index of all 113 scrapers
├── AGENTS.md                # Instructions for autonomous coding agents
├── SKILL.md                 # Agent Skill definition
└── LICENSE                  # Apache-2.0
```

---

## Verify Scraped Emails with OpenVerify

Scraping leads is only half the workflow — before sending outreach, verify your extracted emails with our open-source Go sibling project **[OpenVerify](https://github.com/DrunkCodes/OpenVerify)** (Apache-2.0, zero external dependencies, live SMTP + catch-all + disposable detection):

```bash
# 1. Scrape leads with OpenScrape
node packages/cli/bin/openscrape.mjs run google-maps \
  --proxy "$PROXY_URL" \
  --input '{"enableSearch":true,"searchTasks":[{"query":"dentists","location":"Austin, TX"}],"fetchEmails":true,"placesPerQuery":50}' \
  --out leads.json

# 2. Verify emails & keep only deliverable leads with OpenVerify
openverify bulk leads.json --only-deliverable --out verified_leads.json
```

Both **OpenScrape** and **OpenVerify** ship with built-in **MCP servers**, so AI agents can scrape leads and verify every email end-to-end.

---

## Contributing

Websites evolve constantly! If a target changes its layout or API, PRs are very welcome. See [`CONTRIBUTING.md`](CONTRIBUTING.md) for testing and submission instructions.

## Disclaimer & Responsible Use

OpenScrape is released under the **Apache-2.0 License** for educational, research, and legitimate data-extraction purposes. Users are solely responsible for complying with applicable laws, data privacy regulations, robots.txt, rate limits, and the Terms of Service of any target website they scrape.

---

If OpenScrape saved you weeks of engineering time, consider giving the repo a **⭐ Star** so other developers and AI builders can find it!
