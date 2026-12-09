# LinkedIn People Search Scraper

**Find the right people on LinkedIn — fast.** Collect clean, structured profile data for recruiting, sales, research, and AI workflows. Lightweight by design: **512 MB RAM**, results delivered to your dataset **in real time** as each profile is collected.

Built for recruiters, growth teams, founders, and developers who need **reliable people data at scale** — without heavy infrastructure or long wait times.

---

## Why this Actor

| | LinkedIn People Search Scraper | Typical heavy scraper |
|---|-------------------------------|------------------------|
| **Speed** | ~1–3 s per profile | 5–15 s per profile |
| **Memory** | **256–512 MB** default | 2–4 GB+ |
| **Setup** | Run from Apify Console in seconds | Complex config & maintenance |
| **Cost** | Low compute, efficient runs | High |
| **Output** | Structured JSON, LLM-ready | Often messy or incomplete |
| **Scale** | Up to **1,000 profiles** per keyword | Often capped lower |

---

## What you get

Every record is a complete **profile row** with `featureType: "profile"` and `scrapedAt` — ready to filter, export, or pipe into any tool.

### Core profile fields

| Field | Description |
|-------|-------------|
| `fullName`, `firstName`, `lastName`, `headline`, `summary` | Identity & professional summary |
| `location`, `country`, `industry` | Geography & sector |
| `currentTitle`, `currentCompany` | Role today |
| `followersCount`, `connectionsCount` | Reach & network size |
| `experience[]`, `education[]`, `skills[]`, `languages[]` | Full career history |
| `certifications[]`, `websites[]`, `pictureUrl` | Credentials & links |
| `profileUrl`, `publicIdentifier` | Canonical profile URLs & IDs |
| `searchQuery` | Which keyword found this person (keyword mode) |

### Optional contact details

Turn on **Find contacts** to add outreach-ready fields:

| Field | Description |
|-------|-------------|
| `emails[]` | Email addresses |
| `phoneNumber` | Phone number |
| `socialLinks` | Social and web profiles |
| `websites[]` | Personal and company websites |

Set `includeRaw: true` only if you need the full source payload attached to each row (larger output).

---

## Use cases

- **Recruiting & talent sourcing** — find engineers, designers, or executives by title, location, company, school, or industry
- **Sales & lead generation** — build prospect lists of decision-makers at target accounts
- **Founder & investor research** — map teams, backgrounds, and career paths before outreach
- **Market & competitive research** — understand who works where, and how talent is distributed
- **AI & LLM pipelines** — feed structured profiles into scoring, summarization, outreach drafts, or RAG
- **CRM & data products** — sync people data into HubSpot, Airtable, warehouses, or custom apps via Apify API

---

## How it works (for you)

1. **Choose a mode** — search by keyword + filters, or paste profile URLs/handles directly.
2. **Set your filters** — location, title, company, industry, school (same logic as LinkedIn people search).
3. **Run** — profiles appear in your dataset as they are collected. No batching delay at the end.
4. **Export or integrate** — JSON, CSV, Excel, API, webhooks, or MCP-connected AI tools.

---

## LLM & MCP integration

Output is **structured JSON** — ideal for ChatGPT, Claude, Gemini, LangChain, LlamaIndex, CrewAI, and custom agents.

### Recommended workflow

1. Run the Actor with your keywords and filters.
2. Fetch dataset items via [Apify API](https://docs.apify.com/api/v2) or export JSON/CSV.
3. Pass records to your LLM with a system prompt, or index into a vector store.

### Example: profile record for an LLM prompt

```json
{
  "featureType": "profile",
  "fullName": "Jane Doe",
  "headline": "VP Engineering at Acme",
  "location": "San Francisco Bay Area",
  "currentTitle": "VP Engineering",
  "currentCompany": "Acme",
  "experience": [
    { "title": "VP Engineering", "company": "Acme", "dateRange": "2022 – Present" }
  ],
  "education": [
    { "school": "Stanford University", "degree": "MS", "field": "Computer Science" }
  ],
  "skills": ["Leadership", "Distributed Systems", "Product Development"],
  "followersCount": 12500,
  "emails": ["jane.doe@acme.com"],
  "phoneNumber": "+1-555-0100",
  "profileUrl": "https://www.linkedin.com/in/janedoe",
  "searchQuery": "VP engineering fintech",
  "scrapedAt": "2026-07-08T12:00:00.000Z"
}
```

### Apify MCP (Model Context Protocol)

Use the [Apify MCP server](https://docs.apify.com/platform/integrations/mcp) so AI assistants can:

- **Run** this Actor from natural-language instructions
- **Read** dataset results directly in the chat
- **Chain** with other Actors (enrich → score → CRM → email)

**Typical MCP flow:**

```
User: "Find 50 software engineers in Berlin at fintech companies"
→ MCP runs Actor with searchMode=keyword, keywords=["software engineer"],
  location=Berlin, industry=Fintech, profilesPerQuery=50
→ MCP reads dataset items
→ LLM ranks candidates and drafts outreach
```

---

## Input reference

| Input | Type | Default | Description |
|-------|------|---------|-------------|
| `searchMode` | enum | `keyword` | `keyword` — find people by search terms; `url` — collect specific profiles |
| `keywords` | string[] | `["software engineer"]` | Search terms (one run per keyword). Keyword mode only. |
| `profileUrls` | string[] | — | Profile URLs or handles. URL mode only. |
| `location` | string | — | Geographic filter (e.g. "London", "United States") |
| `title` | string | — | Job title / role filter |
| `currentCompany` | string | — | Current employer filter |
| `pastCompany` | string | — | Past employer filter |
| `industry` | string | — | Industry filter |
| `school` | string | — | School / university filter |
| `profilesPerQuery` | integer | `25` | Max profiles per keyword (1–1000) |
| `findContacts` | boolean | `false` | Look up emails, phones, and social profiles |
| `maxItems` | integer | `1000` | Total profile cap for the run |
| `includeRaw` | boolean | `false` | Attach full source payload per row |
| `proxyConfiguration` | object | residential US | Connection settings (US residential recommended) |

Full schema: **Input** tab on Apify Console or `.actor/input_schema.json`.

---

## Output reference

Each dataset row = **one person profile**.

| `featureType` | Value | Meaning |
|---------------|-------|---------|
| `profile` | always | A LinkedIn person profile |

**Dataset views** in Apify Console: **Overview**, **Profiles**.

**Export formats:** JSON, CSV, Excel, RSS, or [Apify API](https://docs.apify.com/api/v2).

**Fetch results via API:**

```bash
GET https://api.apify.com/v2/datasets/{datasetId}/items?format=json
```

---

## Quick start examples

**Keyword search — engineers in the US**

```json
{
  "searchMode": "keyword",
  "keywords": ["software engineer"],
  "location": "United States",
  "title": "Software Engineer",
  "profilesPerQuery": 50
}
```

**Target a company**

```json
{
  "searchMode": "keyword",
  "keywords": ["product manager"],
  "currentCompany": "Stripe",
  "location": "San Francisco Bay Area",
  "profilesPerQuery": 100
}
```

**Specific profiles + contacts**

```json
{
  "searchMode": "url",
  "profileUrls": ["williamhgates", "https://www.linkedin.com/in/satyanadella"],
  "findContacts": true,
  "maxItems": 10
}
```

**High-volume list build**

```json
{
  "searchMode": "keyword",
  "keywords": ["data scientist", "machine learning engineer", "ML engineer"],
  "location": "London",
  "industry": "Financial Services",
  "profilesPerQuery": 200,
  "maxItems": 500
}
```

### API quick start

```bash
curl -X POST "https://api.apify.com/v2/acts/YOUR_ACTOR_ID/runs?token=YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "searchMode": "keyword",
    "keywords": ["software engineer"],
    "location": "United States",
    "profilesPerQuery": 25
  }'
```

---

## Performance & reliability

- **Lightweight** — default **512 MB** memory is enough for most runs, including large keyword searches.
- **Real-time output** — each profile is written to the dataset immediately; long runs do not pile up in memory.
- **Residential US proxy** is recommended for the best consistency on LinkedIn.
- **Up to 1,000 profiles per keyword** and **100,000 total** per run (`maxItems`).

---

## Limitations & compliance

- Public profile visibility depends on each person's LinkedIn privacy settings.
- Contact fields are best-effort and may not be available for every profile.
- This is an unofficial tool — not affiliated with LinkedIn. Use responsibly and comply with applicable laws and LinkedIn's Terms of Service.

---

## Contact & custom work

Need something beyond this Actor? I build **custom scrapers**, **data pipelines**, and **full-stack web applications** for startups and enterprises.

- **Email:** [dubem115@gmail.com](mailto:dubem115@gmail.com)
- **GitHub:** [github.com/DrunkCodes](https://github.com/DrunkCodes)

Reach out for:

- Custom Apify Actors (any website or data source)
- LinkedIn, social, and job-board data projects at scale
- LLM & MCP integrations with your data stack
- Web apps, dashboards, and automation tools

---

*LinkedIn People Search Scraper · by [DrunkCodes](https://github.com/DrunkCodes)*