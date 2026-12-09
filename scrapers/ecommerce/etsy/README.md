# Etsy Real-Time Data

Live Etsy resale intelligence for vintage sellers, cross-listers, and pricing teams: discover listings, track shop inventory, research sellers, and monitor sold history with structured results and real-time alerts.

> **Free trial:** Free Apify plans receive at most **2 results per run**. Upgrade your Apify plan for the full requested volume. Paid result charges and your run spending limit still apply.

## Who it is for

Vintage resellers, sourcing teams, cross-listers, arbitrage researchers, and pricing-bot builders who need fresh Etsy listing and shop information.

- Compare asking prices for vintage workwear and collectibles.
- Track a competitor shop's current inventory.
- Discover niche products for cross-listing research.
- Research public seller ratings, location, and shop sales.
- Monitor publicly visible sold items without mistaking asking prices for sale prices.
- Send fresh finds to Slack or a custom inventory workflow.

## Features

| Checkbox | What you receive | Required input |
| --- | --- | --- |
| Listing Search — on by default | Listing cards, displayed prices, images, shop information when available | Search keywords |
| Listing Details | One row for each requested listing; available full details or a partial row | Listing URLs or numeric IDs |
| Shop Inventory | Current public listings from each shop | Etsy shop names |
| Seller Profile | Description, location, rating, review count, sales, and other public shop facts | Etsy shop names |
| Sold History | Public sold listing titles, images, IDs, and shop names | Etsy shop names |
| Scrape By URL | Listings from market/shop URLs, or a specific listing | Supported Etsy URLs |
| Enrich with full listing details | Adds available details to the same discovery/inventory row | Enable alongside discovery or inventory |

**Current availability:** Full listing details are frequently unavailable. Listing Details still saves a partial row with the requested ID and URL. Discovery records are never discarded when enrichment is unavailable; `detailsFetched` remains `false`. Choose discovery without enrichment for the quickest results.

**Unlocking full details (optional):** paste an Etsy app key (`Etsy app key` input) to receive complete descriptions, materials, images, categories, and shop ratings through Etsy's official data service. Create a free app at developers.etsy.com, then paste the keystring and shared secret as `keystring:secret`. Without a key, detail rows stay partial; a rejected key simply falls back to partial rows and never stops the run.

Sold history is **not verified transaction-price data**. Etsy does not generally publish sale dates or transaction prices; those values stay empty. A shop may keep its sold items private. Brand, size, and condition are not universal Etsy filters: include those terms in your keywords instead.

## Quick start

Select **Listing Search**, keep enrichment off, enter one keyword, and start with a cap of 10:

```json
{
  "enableListingSearch": true,
  "searchKeywords": ["carhartt detroit jacket"],
  "searchMaxResults": 10,
  "searchFetchFullDetails": false,
  "country": "US"
}
```

Empty input also works: search defaults to three small vintage searches, capped at 10 results **per keyword**. The Console prefill uses `carhartt detroit jacket`, `vintage 90s levis 501`, and `patagonia fleece`. The free-trial cap is shared across all features and keywords, not multiplied by them.

To research a shop, turn off Listing Search and enable the desired shop features:

```json
{
  "enableListingSearch": false,
  "enableSellerListings": true,
  "enableSellerProfile": true,
  "enableSoldHistory": true,
  "sellerShopNames": ["TimeWornPT"],
  "sellerMaxListings": 10,
  "soldMaxItems": 10
}
```

Shop availability changes; the example shop is illustrative, not a guaranteed source of a specific product.

## Full input reference

All inputs are optional until their feature is enabled. An enabled feature with explicitly empty required fields fails clearly before collection. To run only a secondary feature, set `enableListingSearch` to `false`.

| Input | Type | Default | Meaning / example |
| --- | --- | --- | --- |
| `enableListingSearch` | boolean | `true` | Discover listings |
| `searchKeywords` | string[] | Three demo keywords | `["vintage 90s levis 501"]`; explicit `[]` is invalid when search is on |
| `searchMaxResults` | integer | `10` | Maximum per keyword, 1–100000 |
| `searchSort` | string | `relevance` | `relevance`, `newest`, `price_low_to_high`, `price_high_to_low` |
| `searchMinPrice` | number | unset | Optional minimum displayed price, e.g. `25` |
| `searchMaxPrice` | number | unset | Optional maximum displayed price, e.g. `200` |
| `searchVintageOnly` | boolean | `false` | Request Etsy's vintage selection |
| `searchFetchFullDetails` | boolean | `false` | Enrich discovery and inventory rows in place; adds a little extra time per record |
| `enableListingDetails` | boolean | `false` | Collect specific listings |
| `listingUrls` | string[] | `[]` | `https://www.etsy.com/listing/4301561699/carhartt-j97-plaid-detroit-jacket-moss` |
| `listingIds` | string[] | `[]` | `["4301561699"]` |
| `enableSellerListings` | boolean | `false` | Collect shop inventory |
| `enableSellerProfile` | boolean | `false` | Collect shop profiles |
| `sellerShopNames` | string[] | `[]` | `["TimeWornPT"]`; names, not URLs |
| `sellerMaxListings` | integer | `10` | Maximum inventory rows per shop, 1–100000 |
| `enableSoldHistory` | boolean | `false` | Collect public sold items |
| `soldMaxItems` | integer | `10` | Maximum sold rows per shop, 1–100000 |
| `enableScrapeByUrl` | boolean | `false` | Collect supported URLs |
| `scrapeUrls` | string[] | `[]` | Listing, `/shop/Name`, `/shop/Name/sold`, or `/market/vintage_jacket` URLs |
| `scrapeMaxResults` | integer | `10` | Maximum rows per market/shop URL, 1–100000; a listing URL produces one row |
| `country` | string | `US` | `US`, `UK`, `CA`, `AU`; `GB` is also accepted in programmatic input |
| `webhookUrl` | string | unset | Your optional delivery destination |
| `webhookFormat` | string | `json` | `json` or `slack` |
| `proxyConfiguration` | object | Residential, US | Standard Apify connection configuration; the selected market is used when this object is omitted |

Prices remain in the currency Etsy displays, including when a shop is available in a different supported market. **Always use `currency` when comparing prices.** Sorting and price selections reflect Etsy's choices; promoted placements can differ. No extra post-collection filtering removes partial records. Results are deduplicated by listing within each feature. The same listing can intentionally occur in different features.

## Output field reference

Rows stream to the default dataset. Download them using the Console's JSON, CSV, or Excel export. Unavailable scalar fields are `null`; unavailable arrays are empty. No original source dumps are included.

### Every row

| Field | Type | Meaning |
| --- | --- | --- |
| `featureType` | string | `listing_search`, `listing_details`, `seller_listings`, `seller_profile`, `sold_history`, `scrape_by_url` |
| `recordType` | string | `listing` or `shop` |
| `scrapedAt` | string | ISO-8601 collection timestamp |
| `url` | string | Etsy listing or shop URL |
| `detailsFetched` | boolean | Whether full details were successfully added |

### Listing rows

| Fields | Types | Meaning |
| --- | --- | --- |
| `item_id`, `item_url` | string | Listing identity and URL |
| `title`, `description` | string or null | Public title; description when available |
| `main_image_url` | string or null | Main listing image |
| `additional_image_urls` | string[] | Other available images |
| `current_price`, `original_price` | number or null | Displayed current and original asking prices, never inferred transaction prices |
| `currency` | string or null | Displayed currency, e.g. `USD` or `GBP` |
| `discount_percentage` | number or null | Percentage reduction from original asking price |
| `status` | string or null | `available`, `sold`, or `unavailable`; unknown on partial rows |
| `free_shipping` | boolean or null | Whether free shipping is explicitly shown |
| `seller_shop_name`, `seller_id`, `seller_url` | string or null | Public shop identity when available |
| `rating`, `review_count` | number or null | Public rating information shown with the listing; may describe its shop |
| `category` | string or null | Category when full details are available |
| `materials` | string[] | Published materials when available |
| `position` | integer | Order within the feature task; `0` for direct partial lookups |
| `search_keyword` | string or null | Discovery keyword, if applicable |
| `sold_at` | string or null | Public sale date when available; generally `null` |

### Shop profile rows

| Fields | Types | Meaning |
| --- | --- | --- |
| `seller_shop_name` | string | Etsy shop name |
| `seller_id`, `display_name` | string or null | Public shop identity |
| `description`, `location`, `avatar_url` | string or null | Shop description, location, and image |
| `rating`, `review_count` | number or null | Public shop review summary |
| `total_sales`, `total_listings`, `admirers` | number or null | Published shop counts |
| `member_since` | string or null | Published joining year |

### Run summary

The `OUTPUT` value in the default key-value store contains:

```json
{
  "totalPushed": 2,
  "spendingLimitReached": false,
  "paywall": {
    "detected": true,
    "isPaying": false,
    "pricingTier": "FREE",
    "limited": true,
    "blocked": false,
    "freeTierMaxItems": 2
  },
  "featureCounts": { "listing_search": 2 },
  "failedTasks": 0
}
```

`limited` means the free-trial cap was applied, not that two results were necessarily found. The run stops gracefully when the spending limit is reached. A collection task that cannot finish is counted in `failedTasks`; saved results remain available.

## Webhook guide

Set `webhookUrl` and choose a format. Each successful dataset write triggers a best-effort notification. Notifications do not delay normal collection. Deliveries are bounded and given a short completion window before exit; slow, failed, or overloaded destinations can miss notifications. The dataset is the source of truth. There are no automatic redeliveries or guaranteed notification ordering.

**JSON:** `webhookFormat: "json"` sends exactly the normalized row shown in the dataset. Connect it to an inventory service, Make, Zapier, or your own alert workflow.

**Slack:** use a Slack incoming-webhook URL and `webhookFormat: "slack"`. The message contains a listing or shop name, its price when available, and an Etsy link:

```json
{
  "enableListingSearch": true,
  "searchKeywords": ["patagonia fleece"],
  "searchMaxResults": 10,
  "webhookUrl": "https://hooks.slack.com/services/YOUR/PRIVATE/DESTINATION",
  "webhookFormat": "slack"
}
```

Keep destination URLs private. They are never included in dataset rows or notifications. Delivery failures never undo saved results or stop collection.

## MCP and AI agents

Use the [Apify MCP server](https://docs.apify.com/platform/integrations/mcp) to let your assistant find and run this Actor, then inspect its dataset. Ask it to use `etsy-real-time-data` under the published owner's account.

Example question:

> Find 10 Etsy listings for vintage Carhartt Detroit jackets, show their asking prices with currencies and shop names, and explain any unavailable details. Do not treat asking prices as completed sale prices.

Agents can use the same checkbox inputs as Console users. Keep caps explicit and use `detailsFetched` to distinguish full from partial records.

## FAQ

**Which connection setting should I use?** Residential is the default and recommended for consistent results. Choose your market, and review currency values on shop results.

**What does the free tier receive?** Up to two records across the entire run. Paid Apify plans receive the requested volume, subject to their spending limit. An owner may instead disable the trial; those runs finish cleanly with no rows and an upgrade message.

**How fresh is the data?** Results reflect what Etsy makes available at collection time. Availability, asking prices, discounts, and counts can change between runs. Check `scrapedAt`.

**Why are full details missing?** Some listings do not currently provide full details. You still receive the discovered card or requested ID and URL, with `detailsFetched: false`. No missing facts are invented. Adding an Etsy app key (see above) fills in complete details for listings that are still active.

**Can I use sold items as transaction comps?** Not as verified prices. Public sold rows often include only a title and image. Transaction prices and dates remain empty unless actually public.

**Are result counts guaranteed?** No. Caps are maxima. Etsy may expose fewer matches, a shop may be private, and trial or spending limits can stop the run earlier.

## Local development

Requires Node.js 22 or newer. Install with `npm ci`, copy the credential-free environment example into a private local environment file, and fill its connection settings. Copy the sample input if you need custom inputs. No local secrets should be committed.

```bash
npm run typecheck
npm run build
npm test
npm run start:local
```

Local results and the `OUTPUT` summary are written under `output/`. Set `LOCAL_INPUT` to use another input file or `LOCAL_OUTPUT_DIR` to separate runs. Local development is not trial-gated unless the Apify payment-status environment variables are present.
