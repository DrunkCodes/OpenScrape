# TikTok Comments Scraper

**Turn any TikTok video or topic into a clean, structured comments dataset — then optionally enrich every commenter into a full creator profile.**

Built for marketers, researchers, agencies, and AI teams who need reliable TikTok comment data without wiring up brittle scripts. Results stream directly to your dataset in real time, with optional webhook delivery for live pipelines.

---

## Why teams use this actor

- **Zero setup, instant results** — the input is prefilled, so you can click **Start** and get comments back immediately.
- **Two ways to find comments** — by topic/keyword or by pasting exact video links.
- **Commenter enrichment** — go beyond the comment: turn each unique commenter into a full creator profile (followers, likes, bio, verification).
- **Production-grade at scale** — data streams to the dataset as it's collected (no memory blow-ups on long runs) and work runs in parallel for speed.
- **Agent-ready** — structured JSON output, a typed input schema, and webhook support make it a drop-in tool for LLMs, MCP servers, and automation workflows.

---

## Use cases

| Goal | How this actor helps |
| --- | --- |
| **Social listening & brand monitoring** | Pull comments on competitor or campaign videos to track sentiment and recurring themes. |
| **Influencer & creator discovery** | Enable enrichment to surface high-potential commenters (follower counts, engagement, bio) as outreach leads. |
| **Trend & campaign research** | Scan comments across a topic to find what audiences actually say — language, pain points, memes. |
| **Sentiment & NLP training data** | Export clean `text` + `createTime` + `diggCount` rows straight into your models. |
| **Lead generation** | Enriched commenter profiles become a structured list of real people interested in a niche. |
| **Community management** | Identify top commenters and most-liked replies to reward or respond to. |

---

## Quick start

1. Open the actor and hit **Start** — the input already includes a sample video and sensible defaults.
2. Want different data? Paste your own **Video URLs**, add **Find videos by keyword**, and set **Max comments per video**.
3. Optional: switch on **Enrich commenter profiles** to also get creator profiles.
4. Results appear in the **Dataset** as they're collected. Add a **Webhook URL** to push each row to your own system in real time.

---

## Input

All fields are optional except that at least one comments source must be provided.

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `enableComments` | boolean | `true` | Collect comments. |
| `commentKeywords` | array | `["dance"]` | Topics to find videos for, then comment on the top results. |
| `commentSearchMaxVideos` | integer | `5` | How many videos to take per keyword (1–50). |
| `commentVideoUrls` | array | sample video | Exact TikTok video URLs to scrape comments from. |
| `commentVideoIds` | array | `[]` | Numeric video IDs as an alternative to URLs. |
| `commentsMaxResults` | integer | `30` | Max comments saved per video (1–100). |
| `commentMinDiggs` | integer | `0` | Keep only comments with at least this many likes (0 = off). |
| `enrichCommenters` | boolean | `false` | Turn each unique commenter into a full creator profile. |
| `enrichMaxProfiles` | integer | `200` | Cap on enriched profiles (1–2000). |
| `region` | string | `US` | Market used for content ranking (e.g. `US`, `GB`, `FR`). |
| `webhookUrl` | string | `""` | Optional real-time POST destination for every record. |
| `webhookFormat` | string | `json` | `json` (full record) or `slack` (short message). |
| `includeRaw` | boolean | `false` | Attach extra source details on enrichment rows (advanced). |

---

## Output

Every row is a flat, JSON-serializable object written to the dataset. Two record types are produced.

### `comment` rows

```json
{
  "featureType": "comment",
  "commentId": "7317124481468957471",
  "text": "This is literally Nick Sturniolo",
  "createTime": "2023-12-27T04:20:20.000Z",
  "diggCount": 72990,
  "replyCount": 57,
  "author": "zoie_crawford",
  "authorId": "6571124560153264138",
  "videoId": "7316816041844296992",
  "url": "https://www.tiktok.com/@minervawells19950/video/7316816041844296992",
  "region": "US",
  "position": 1,
  "scrapedAt": "2026-07-18T14:12:32.101Z"
}
```

| Field | Meaning |
| --- | --- |
| `commentId` | Stable comment identifier. |
| `text` | The comment body. |
| `createTime` | When it was posted (ISO 8601). |
| `diggCount` | Likes on the comment. |
| `replyCount` | Number of replies. |
| `author` | Commenter username. |
| `authorId` | Commenter account id. |
| `videoId` | The video the comment belongs to. |
| `position` | Order within the video. |

### `account` rows (only when enrichment is on)

```json
{
  "featureType": "account",
  "userId": "6857661006866842629",
  "uniqueId": "dizzywall816",
  "nickname": "DizzyWall816",
  "signature": "bro fell for the ragebait",
  "verified": false,
  "followerCount": 3244,
  "followingCount": 6020,
  "heartCount": 32300,
  "videoCount": 81,
  "secUid": "MS4wLjABAAAA8euAivKo6tVS8cY3EIMblVYsOqdad-oSOO0OYm_8ZGX1UVCv2C9klvB0vXgtEjU1",
  "url": "https://www.tiktok.com/@dizzywall816",
  "region": "US",
  "discoveryQuery": "commenter_enrichment",
  "scrapedAt": "2026-07-18T14:12:37.864Z"
}
```

The `discoveryQuery` field is set to `commenter_enrichment` so you can tell enriched profiles apart from any other source.

---

## Real-time webhook

Set **Webhook URL** and every record is `POST`ed to it as it's collected (in addition to being saved to the dataset). Use `json` for the full record or `slack` for a short, chat-friendly message. Webhook delivery is best-effort and never blocks the run or the dataset write.

---

## LLM, MCP & automation support

This actor is designed to be called programmatically:

- **Typed input schema** — every field is documented and prefilled, so an LLM or MCP client can fill it correctly without guesswork.
- **Structured JSON output** — flat, consistent records that map cleanly into prompts, vectors, or tables.
- **Dataset + webhook** — read results from the Apify dataset store, or receive each row live via webhook for streaming agents.
- **Runs headless** — trigger it from n8n, Make, Zapier, a cron job, or any agent framework that can call the Apify API.

Pair it with an LLM to summarize sentiment, cluster themes, or score leads directly from the exported comments.

---

## Scale & reliability

- **Streaming by design** — rows are written to the dataset as they're produced, so long runs don't accumulate everything in memory.
- **Parallel collection** — multiple videos are processed concurrently to keep runs fast.
- **Resumable limits** — control volume with per-video and per-profile caps; the run stops cleanly at your max.

---

## Contact

Like this actor or have a custom project in mind? I build **scraping solutions of any kind** and **web apps of any kind** — happy to help.

- **GitHub:** [https://github.com/DrunkCodes](https://github.com/DrunkCodes)
- **Email:** [dubem115@gmail.com](mailto:dubem115@gmail.com)
