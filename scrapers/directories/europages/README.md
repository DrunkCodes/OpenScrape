# Europages Real-Time Data

Turn Europe's largest B2B supplier directory into a clean, structured lead list. Give it a product or service and, optionally, the European market you care about ("industrial packaging" in Germany, "adhesive tape" across Europe) and it streams back verified manufacturers, distributors and wholesalers with their **country, city, website, phone, full address, coordinates and product categories** — ready for your CRM, outreach tool or spreadsheet. Turn on individual features only if you need them, and get your results as JSON while the run is still going.

> **Free Apify plans get a 2-result sample per run.** Every run on a free plan is capped at 2 records so you can try it end to end. Upgrade to any paid Apify plan to collect the full dataset — there is no cap on paid plans.

---

## Who this is for

- **B2B lead-generation and appointment-setting agencies** building targeted European supplier lists.
- **Procurement, sourcing and category teams** mapping who actually makes a product in a given market.
- **Market-research and competitive-intelligence analysts** sizing supplier landscapes country by country.
- **Export, import and distribution sales teams** hunting for partners, resellers and distributors.
- **Data, RevOps and enrichment teams** feeding company, website and product-category data into a CRM.
- **AI agents and researchers** that need a fresh, structured European supplier graph on demand.

## What you can do with it

1. **Build a market map.** Search one product across every market you sell into and see which countries are strongest — useful before you commit to a trade show or a distributorship.
2. **Fill a pipeline fast.** Collect companies by product category and country, then push each new record straight into HubSpot, Pipedrive, Airtable or Google Sheets as it arrives.
3. **Find the right supplier type.** Separate manufacturers from distributors and service providers so you talk to the party that actually makes or moves the goods.
4. **Qualify before you reach out.** Sort by founding year, employee range and delivery area, and filter for companies that publish a website you can contact.
5. **Enrich an existing list.** Already have Europages links or company ids? Run Company Profiles to replace those references with full, structured records.
6. **Monitor a category.** Schedule a recurring run over the same search to catch newly listed suppliers and pass them to your team as they appear.

---

## Features

Every feature is a checkbox. The primary search is on by default, with a tiny demo prefilled so your first run returns real suppliers immediately.

| Feature | Default | What it gives you |
| --- | --- | --- |
| 🔎 **Supplier search** | **On** | One row per supplier for each product/service + market you enter: company name, country, city, supplier type, delivery area, founding year, employee range, published products and the number of products available. |
| 🎯 **Lead details** | **On** | Enriches every company **in place** with its website, phone, full address, coordinates, description, product categories, and any publicly published emails and social profiles. Never filters rows — you always know your output count. |
| 📋 **Company Profiles** | Off | Full records for companies you already have, by company link or by company id. |
| 🔗 **Scrape By URL** | Off | Paste a Europages supplier results link (collects every company on it) or a company link (one complete record). |

**Suggested pairings**

- *Fast list building:* Supplier search on, Lead details off — a lean list in seconds, then enrich later.
- *Outreach-ready:* Supplier search + Lead details on — websites, phones, addresses and categories in one pass.
- *Market entry:* Supplier search with a market on every row, one row per country you are evaluating.
- *List cleanup:* Company Profiles + Lead details — turn bare links and ids into full company records.

---

## Input reference

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `enableSearch` | boolean | `true` | Turns the primary supplier search on or off. |
| `searchTasks` | array | demo prefilled | One row per search: `what` (required), optional `country`, optional `maxResults`. |
| `searchTasks[].what` | string | — | A product or service, e.g. `"industrial packaging"`, `"adhesive tape"`, `"hydraulic pumps"`, `"stainless steel fasteners"`. |
| `searchTasks[].country` | string | empty (all of Europe) | A European market as a name or two-letter code, e.g. `"Germany"`, `"DE"`, `"France"`, `"Italy"`, `"Spain"`, `"Netherlands"`, `"Poland"`, `"Portugal"`, `"united kingdom"`. |
| `searchTasks[].maxResults` | integer | falls back to `maxResultsPerTask` | Suppliers for this search. |
| `maxResultsPerTask` | integer | `10` | Default suppliers per search. |
| `maxPagesPerTask` | integer | empty (until done) | Optional safety cap on how deep a single search goes. |
| `enableLeadDetails` | boolean | `true` | Enriches every company in place (never filters). Adds a little extra time per company. |
| `maxProductsPerCompany` | integer | `10` (1–100) | How many published product names to carry per row. |
| `enableCompanyDetails` | boolean | `false` | Full records for links/ids you supply. |
| `companyIds` | string[] | `[]` | Company ids — the number at the end of a company link, e.g. `20121348`. |
| `companyUrls` | string[] | `[]` | Full Europages company links. |
| `enableScrapeByUrl` | boolean | `false` | Collect straight from links you already have. |
| `scrapeUrls` | string[] | `[]` | Europages supplier results links or company links. |
| `maxItems` | integer | `10000` | Global cap across all features for the run. |
| `concurrency` | integer | `5` (1–8) | How many companies to enrich at once. Higher is faster. |
| `delayBetweenRequestsMs` | integer | `250` (0–5000) | Polite pacing between batches. |
| `webhookUrl` | string | empty | Optional real-time push of every record in addition to the dataset. |
| `webhookFormat` | `json` \| `slack` | `json` | Payload shape for the webhook. |
| `proxyConfiguration` | object | Apify residential, US exit | Change only if you need a different country exit. |

### Example input

```json
{
    "enableSearch": true,
    "searchTasks": [
        { "what": "industrial packaging", "country": "Germany", "maxResults": 20 },
        { "what": "adhesive tape", "country": "FR", "maxResults": 20 },
        { "what": "hydraulic pumps", "maxResults": 10 }
    ],
    "enableLeadDetails": true,
    "maxProductsPerCompany": 10,
    "maxItems": 50,
    "concurrency": 5,
    "webhookUrl": "https://hooks.example.com/europages",
    "webhookFormat": "json"
}
```

### Enrich an existing list instead of searching

```json
{
    "enableSearch": false,
    "enableCompanyDetails": true,
    "companyIds": ["20121348"],
    "companyUrls": ["https://www.europages.co.uk/BRUNO-UNGER-GMBH-CO-KG/DEU030545-00101.html"],
    "enableLeadDetails": true
}
```

---

## Output

Every row is written to the run's dataset the moment it is collected. Three row families share one shape, distinguished by `featureType` (`search`, `company_details`, `scrape_by_url`).

| Field | Description |
| --- | --- |
| `featureType` | Which feature produced the row. |
| `name` | Company name. |
| `companyId` / `companyUrl` | Stable company identifier and its profile link. |
| `country` / `countryCode` / `city` / `street` / `postalCode` / `location` | Full, CRM-ready address. |
| `geo` | `{ lat, lng }` coordinates. |
| `website` / `phone` / `phones` / `emails[]` / `socials` | Contact details, where publicly published. |
| `supplierTypes[]` | Manufacturer/Producer, Distributor, Service provider, Wholesaler … |
| `distributionArea` | How far this supplier delivers, e.g. `Worldwide`, `Europe`. |
| `foundingYear` / `employeeCount` | Company size and age signals. |
| `categories[]` | **Product categories** the company publishes. |
| `products[]` / `productCount` | Named products (capped by `maxProductsPerCompany`) and how many exist. |
| `description` / `logoUrl` / `imageUrl` | Profile copy and brand assets. |
| `hasWebsite` / `leadDetails` / `detailsFetched` | Flags telling you exactly what was collected for the row. |
| `searchTerm` / `searchCountry` / `searchTaskLabel` / `position` / `totalAvailable` | Search context (search rows). |
| `requested` / `found` | What you asked for and whether it was found (company profile rows). |
| `url` / `pageType` | The link you supplied and what kind of page it was (scrape-by-URL rows). |
| `scrapedAt` | When the row was collected. |

A per-run summary is saved under the `OUTPUT` key, including totals and the paywall status (`detected`, `isPaying`, `pricingTier`, `limited`, `blocked`, `freeTierMaxItems`).

The dataset ships with two ready-made views: **Overview** (everything) and **Leads** (companies with contact details, built for outreach).

---

## Webhooks

Set `webhookUrl` (and `webhookFormat`) and every record is POSTed to your URL at the same moment it lands in the dataset. Delivery is best-effort: a webhook that fails never interrupts the run or the dataset.

- **`json`** — the full record object, identical to the dataset row.
- **`slack`** — a Slack-ready message with the company name, location, phone, website, email and category.

Works with Slack incoming webhooks, Zapier, Make, n8n, HubSpot workflows, or your own service.

## Use it from an AI agent (MCP)

Europages Real-Time Data is available through Apify's MCP server, so agents can run it and read the results as structured data. Connect Apify's MCP server to your client, then ask for outcomes rather than for methods, for example:

> *"Find industrial packaging suppliers in Germany and Italy with a website and phone number, and give me a table of company, country, website and product categories."*

Because every run writes the same stable schema, an agent can join it against your CRM or filter it on `country`, `supplierTypes`, `categories` or `hasWebsite` without any cleanup.

---

## FAQ

**Do I need my own proxies?** No. Runs use Apify's residential connectivity by default, with a US exit. If you need a specific country exit, change it in the Connection section of the input.

**Why did I only get 2 results?** You are on a free Apify plan — free runs export a 2-record sample. Upgrade to any paid plan and the same run returns everything it finds.

**How fresh is the data?** Every record is collected during the run it appears in. Schedule the actor to keep a category current, or run it again before an outreach push.

**How many results can one search return?** A search keeps going until you have as many suppliers as you asked for, or the directory runs out. Use `maxResultsPerTask` and `maxItems` to keep a run inside a budget.

**Does enabling Lead details reduce my row count?** No. Lead details only ever add fields to a row. Companies with nothing extra to add are still exported, so counts and pricing stay predictable.

**What happens if a company has no website or no email published?** The row is still exported with everything that was found, and `hasWebsite` tells you at a glance whether contact details are available.

**What if I ask for a market that has no suppliers for my term?** The run tells you and searches all of Europe instead, so you still get results rather than an empty dataset.

**Can I get an email per company?** Emails appear when a company publishes them. Set `maxProductsPerCompany` and enrichment options to suit your output size, and expect email coverage to be strongest for companies with an active website.

**How do I get results into my CRM?** Add a `webhookUrl` and point it at your CRM, automation platform or Slack.

---

## Support

Found a bug or need a field we do not collect yet? Open an issue on the actor's GitHub repository and we will take a look.
