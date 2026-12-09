# Google Jobs Real-Time Data

**The fastest way to collect Google Jobs listings on Apify.** Turn any job search into clean, structured JSON — ready for spreadsheets, dashboards, automations, and AI workflows. Results land in your dataset **in real time**, as each job is found.

Built for recruiters, talent teams, job boards, market researchers, and builders who need **reliable hiring data at scale** — without slow setups or messy exports.

---

## Why this Actor

| | Google Jobs Real-Time Data | Typical job data tool |
|---|---------------------------|------------------------|
| **Speed** | Fast collection per keyword | Often slow per listing |
| **Setup** | Run in seconds with prefilled defaults | Often complex configuration |
| **Output** | Structured JSON, LLM-ready | Often messy or incomplete |
| **Filters** | Full Google Jobs search filters | Often keyword-only |
| **Modes** | Google Jobs search · Google Careers | Usually one source only |
| **Delivery** | Real-time dataset + optional webhook | Often batch-only |

---

## Two ways to collect jobs

| Mode | What it does | Best for |
|------|--------------|----------|
| **Google Jobs search** | Keyword + location search with filters across Google Jobs | Market scans, role tracking, location-based hiring |
| **Google Careers** | Open roles posted on Google Careers | Google-specific hiring, employer brand monitoring |

Enable one or combine both in a single run. Both modes share your keywords and location.

---

## What you get — every job, fully structured

Each record is one job posting with `featureType`, identifiers, and `scrapedAt` so you can sort, filter, and join with your own data.

| Field | What it tells you |
|-------|-------------------|
| `title`, `company`, `location`, `workplaceType` | Role, employer, place, remote/hybrid/onsite |
| `via` | Where the listing was sourced from |
| `jobUrl`, `applyLink`, `shareLink` | Direct links to view or apply |
| `description`, `descriptionHtml` | Full job description (when detail fetch is on) |
| `scheduleType`, `salary`, `extensions` | Employment type, pay signals, and extra tags |
| `postedAt`, `postedAtLabel` | How fresh the listing is |
| `jobHighlights`, `applyOptions` | Structured highlights and apply destinations |
| `thumbnail` | Company or role image when available |
| `searchQuery`, `searchLocation`, `searchTaskLabel`, `position` | Which search produced this row and its rank |
| `sourceMode` | `aggregator` (Google Jobs) or `careers` (Google Careers) |

Set `includeRaw: true` if you need extended record data for custom processing.

**`featureType` values:** `job`

---

## Search like Google Jobs — get data like a database

Use the **same filters job seekers use on Google Jobs**:

- **Keywords** — one search per keyword (e.g. `software engineer`, `product manager`)
- **Title** — narrow to a specific role name
- **Company** — jobs at Google, Amazon, or any employer
- **Location** — United States, San Francisco, Remote, and more
- **Employment type** — full-time, part-time, contract, internship, temporary
- **Workplace** — on-site, remote, hybrid
- **Date posted** — any time, past month, week, or 24 hours
- **Radius** — kilometers around your location
- **Volume** — up to **500 jobs per keyword**
- **Full details** — toggle rich descriptions and apply links on or off

---

## Use cases — real outcomes

- **Recruiting pipelines** — build candidate-ready job lists by role, location, and seniority
- **Job boards and aggregators** — feed your product with fresh Google Jobs listings daily
- **Market and salary research** — track who is hiring, where, and for what skills
- **Competitive intelligence** — monitor competitor hiring by company and function
- **Sales and BD** — spot companies in hiring mode for timely outreach
- **Staffing agencies** — track demand by region, role, and employer
- **AI assistants and agents** — summarize listings, score fit, draft outreach, or answer hiring questions
- **Data warehouses and CRMs** — push JSON into Snowflake, BigQuery, HubSpot, Airtable, or your stack via API

---

## LLM and MCP integration

Output is **structured JSON** — ideal for ChatGPT, Claude, Gemini, LangChain, LlamaIndex, CrewAI, and custom agents. No cleanup step. No manual formatting. Just records your model can read.

### Recommended workflow

1. Run the Actor with your keywords and location (defaults are prefilled — click **Start** to test immediately).
2. Pull dataset items via [Apify API](https://docs.apify.com/api/v2), webhook, or export JSON/CSV.
3. Pass records to your LLM, vector store, or automation — one job per row.

### Example: one job record for an LLM prompt

```json
{
  "featureType": "job",
  "sourceMode": "aggregator",
  "title": "Software Engineer",
  "company": "Google",
  "location": "Mountain View, CA",
  "workplaceType": "Hybrid",
  "via": "LinkedIn",
  "postedAtLabel": "2 days ago",
  "salary": "$150,000 - $200,000 a year",
  "scheduleType": "Full-time",
  "description": "Minimum qualifications: Bachelor's degree in Computer Science...",
  "applyLink": "https://www.linkedin.com/jobs/view/...",
  "jobUrl": "https://www.google.com/search?...",
  "searchQuery": "software engineer",
  "searchLocation": "United States",
  "position": 1,
  "scrapedAt": "2026-07-11T12:00:00.000Z"
}
```

### Apify MCP (Model Context Protocol)

Connect the [Apify MCP server](https://docs.apify.com/platform/integrations/mcp) so AI assistants can:

- **Run** this Actor from natural-language instructions
- **Read** job results directly in the chat
- **Chain** with other Actors — enrich contacts, send alerts, update spreadsheets

**Example MCP conversation:**

```
User: "Find 25 software engineer jobs in the United States posted this week"

→ MCP runs Google Jobs Real-Time Data with jobKeywords, jobLocation, jobDatePosted=week
→ MCP reads dataset items
→ LLM summarizes hiring trends and top employers
```

### API quick start

```bash
curl -X POST "https://api.apify.com/v2/acts/YOUR_ACTOR_ID/runs?token=YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "enableJobSearch": true,
    "jobKeywords": ["software engineer"],
    "jobLocation": "United States",
    "jobsPerQuery": 25,
    "fetchJobDetails": true
  }'
```

**Fetch results:** `GET https://api.apify.com/v2/datasets/{datasetId}/items?format=json`

**Dataset views in Apify Console:** Overview (core fields) and full dataset export

Export as **JSON**, **CSV**, **Excel**, **RSS**, or via **API**.

---

## Input reference

### Google Jobs search

| Input | Type | Default | Description |
|-------|------|---------|-------------|
| `enableJobSearch` | boolean | `true` | Turn Google Jobs keyword search on or off |
| `jobKeywords` | string[] | `["software engineer"]` | Search keywords — one run per keyword |
| `jobTitle` | string | — | Title filter |
| `jobCompany` | string | — | Company filter |
| `jobLocation` | string | `"United States"` | Location |
| `jobTypes` | enum[] | all | full_time, part_time, contract, internship, temporary |
| `jobRemote` | enum[] | all | onsite, remote, hybrid |
| `jobDatePosted` | enum | `any` | any, month, week, day |
| `jobsPerQuery` | integer | `25` | Max jobs per keyword (1–500) |
| `radiusKm` | integer | `0` | Search radius in km (0 = no radius filter) |

### Google Careers

| Input | Type | Default | Description |
|-------|------|---------|-------------|
| `enableGoogleCareers` | boolean | `false` | Collect jobs from Google Careers |
| *(shared)* | — | — | Uses `jobKeywords`, `jobTitle`, `jobCompany`, and `jobLocation` from Job search |

### Output and global

| Input | Type | Default | Description |
|-------|------|---------|-------------|
| `fetchJobDetails` | boolean | `true` | Full description, highlights, and apply links |
| `includeRaw` | boolean | `false` | Attach extended record data |
| `webhookUrl` | string | — | Optional URL for real-time record delivery (Zapier, Slack, CRM) |
| `webhookFormat` | enum | `json` | `json` (full record) or `slack` (message) |
| `country` | string | `us` | Target country market (us, uk, ca, …) |
| `maxItems` | integer | `1000` | Max total records across all modes |
| `proxyConfiguration` | object | residential US | Connection settings (US residential recommended) |

Full schema: **Input** tab on Apify Console or `.actor/input_schema.json` in this repository.

---

## Quick start examples

**Ready to test — prefilled defaults (just click Start)**

```json
{
  "enableJobSearch": true,
  "jobKeywords": ["software engineer"],
  "jobLocation": "United States",
  "jobsPerQuery": 25,
  "fetchJobDetails": true
}
```

**Remote engineering roles — past week**

```json
{
  "enableJobSearch": true,
  "jobKeywords": ["backend engineer", "full stack developer"],
  "jobLocation": "United States",
  "jobRemote": ["remote"],
  "jobDatePosted": "week",
  "jobsPerQuery": 50,
  "fetchJobDetails": true
}
```

**Jobs at a specific company**

```json
{
  "enableJobSearch": true,
  "jobKeywords": ["engineer"],
  "jobCompany": "Google",
  "jobLocation": "United States",
  "jobsPerQuery": 100
}
```

**Google Careers + Google Jobs in one run**

```json
{
  "enableJobSearch": true,
  "enableGoogleCareers": true,
  "jobKeywords": ["software engineer"],
  "jobLocation": "San Francisco, CA",
  "jobsPerQuery": 50,
  "fetchJobDetails": true
}
```

**Fast summary mode — listings only**

```json
{
  "enableJobSearch": true,
  "jobKeywords": ["data analyst"],
  "jobLocation": "New York, NY",
  "jobDatePosted": "day",
  "jobsPerQuery": 30,
  "fetchJobDetails": false
}
```

---

## Performance and reliability

- **Residential proxy (US recommended)** — best results and consistent throughput when detail fetching is enabled.
- **Default memory: 1024 MB** — comfortable for multi-keyword runs and Google Careers.
- **Streaming output** — each job is written to the dataset immediately; nothing is buffered in memory for long runs.
- **Webhook delivery** — optionally POST each new record to your URL in real time (dataset is always the primary output).
- **Pagination** — automatically continues until your per-keyword limit or `maxItems` is reached.

---

## Limitations and compliance

- This is an unofficial tool — not affiliated with Google.
- Use responsibly and comply with applicable laws and Google's Terms of Service.
- Some fields (e.g. salary, full description) appear only when employers publish them.
- Listing availability can change; expired postings may return summary data only.

---

## Contact and custom work

Need something beyond this Actor? I design and build **custom data solutions** and **full-stack products** for teams that want results — not experiments.

**Email:** [dubem115@gmail.com](mailto:dubem115@gmail.com)  
**GitHub:** [github.com/DrunkCodes](https://github.com/DrunkCodes)

Reach out for:

- **Custom Apify Actors** — any website, job board, or data source
- **Google Jobs and hiring data projects** — pipelines, alerts, and dashboards at scale
- **LLM and MCP integrations** — connect your data to ChatGPT, Claude, and agent workflows
- **Web apps and automation** — data tools, internal platforms, SaaS products, and client-facing apps
- **Any scraping project** — lead generation, market research, monitoring, and enrichment at scale

Whether you need a one-off data feed or a production system, I can help you ship it.

---

*Google Jobs Real-Time Data · by [DrunkCodes](https://github.com/DrunkCodes)*