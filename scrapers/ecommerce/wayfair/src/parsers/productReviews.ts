import type { CheerioAPI } from 'cheerio';
import { cleanText, parseCountFromText, parseRating } from '../utils/parsing.js';

export interface ParsedReview {
  reviewId: string | null;
  rating: number | null;
  title: string | null;
  body: string | null;
  author: string | null;
  date: string | null;
  verifiedPurchase: boolean | null;
  helpfulVotes: number | null;
  photos: string[];
}

/**
 * Rich reviews parser.
 * Extracts as many individual reviews as visible in the rendered PDP HTML.
 * Wayfair often shows 3-5 on initial load + summary stats.
 * For full pagination, the feature can call additional review pages if needed.
 */
export function parseReviews(html: string, $: CheerioAPI, sku: string): ParsedReview[] {
  const reviews: ParsedReview[] = [];

  // Strategy 1: Look for common review card containers (class names often contain "review", "customer-review")
  const reviewSelectors = [
    '[class*="review"]:not([class*="rating"]):not([class*="summary"])',
    '.customer-review',
    '[data-test-id*="review"]',
    'div[aria-label*="review"]',
  ];

  $(reviewSelectors.join(', ')).each((_, el) => {
    const $el = $(el);
    const text = $el.text();

    // Skip if too short or looks like summary/filter
    if (text.length < 30 || /overall|rated|stars|write a review/i.test(text)) return;

    const rating = parseRating(text) || parseRating($el.find('[class*="star"], [aria-label*="star"]').attr('aria-label') || '');
    const title = cleanText($el.find('h3, [class*="title"], [class*="headline"]').first().text());
    let body = cleanText($el.find('p, [class*="body"], [class*="comment"], [class*="text"]').first().text());

    // Fallback body from whole card if no specific p
    if (!body || body.length < 20) {
      body = cleanText(text.replace(title || '', '').replace(/^\d+.*stars?/i, ''));
    }

    const author = cleanText($el.find('[class*="author"], [class*="name"], .reviewer').first().text());
    const date = cleanText($el.find('[class*="date"], time, [class*="posted"]').first().text());

    const verified = /verified purchase|verified buyer/i.test(text);
    const helpful = parseCountFromText(text.match(/(\d+)\s*(helpful|people found|vote)/i)?.[1] || '');

    // Photos in review
    const photos: string[] = [];
    $el.find('img').each((__, img) => {
      const src = $(img).attr('src') || $(img).attr('data-src') || '';
      if (src && (src.includes('wfcdn') || src.includes('customer'))) {
        photos.push(src.startsWith('//') ? 'https:' + src : src);
      }
    });

    // Try to make a pseudo id
    const reviewId = `${sku}-${(author || 'anon').replace(/\s+/g, '')}-${(date || '').replace(/\s+/g, '')}`.toLowerCase().slice(0, 60);

    if (rating || body || title) {
      reviews.push({
        reviewId,
        rating,
        title: title || null,
        body: body || null,
        author: author || null,
        date: date || null,
        verifiedPurchase: verified || null,
        helpfulVotes: helpful,
        photos: photos.slice(0, 5),
      });
    }
  });

  // Strategy 2: Very broad text review mining for lazy loaded content
  if (reviews.length < 3) {
    const broadMatches = html.match(/(\d+(?:\.\d)?)\s*(?:out of 5|star[s]?)[^<]{0,30}([A-Za-z][^<]{40,400}?(?:verified|purchase|helpful|review))/gi) || [];
    broadMatches.forEach(m => {
      const rating = parseRating(m);
      const body = cleanText(m) || '';
      if (rating && body.length > 60) {
        reviews.push({
          reviewId: null,
          rating,
          title: null,
          body: body.slice(0, 400),
          author: null,
          date: null,
          verifiedPurchase: /verified/i.test(m),
          helpfulVotes: null,
          photos: [],
        });
      }
    });
  }

  // Dedup + merge embedded
  const seen = new Set<string>();
  reviews.forEach(r => {
    const key = (r.body || '').slice(0, 50);
    if (key) seen.add(key);
  });

  const embedded = extractReviewsFromEmbedded(html);
  embedded.forEach(er => {
    const key = (er.body || '').slice(0, 30);
    if (!seen.has(key) && (er.rating || er.body)) {
      seen.add(key);
      reviews.push({
        reviewId: null,
        rating: er.rating || null,
        title: er.title || null,
        body: er.body || null,
        author: er.author || null,
        date: er.date || null,
        verifiedPurchase: er.verifiedPurchase || null,
        helpfulVotes: er.helpfulVotes || null,
        photos: er.photos || [],
      });
    }
  });

  // Final dedup
  const finalSeen = new Set<string>();
  return reviews.filter(r => {
    const key = (r.body || '').slice(0, 50);
    if (finalSeen.has(key)) return false;
    finalSeen.add(key);
    return true;
  }).slice(0, 20);
}

// Bonus: try to pull review stats and samples from embedded JSON (common in Wayfair Next.js pages)
export function extractReviewsFromEmbedded(html: string): Partial<ParsedReview>[] {
  const results: Partial<ParsedReview>[] = [];
  try {
    // Try several common patterns for review data
    const patterns = [
      /"reviews"\s*:\s*(\[[\s\S]{50,3000}?\])/i,
      /"customerReviews"\s*:\s*(\[[\s\S]{50,3000}?\])/i,
      /"reviewList"\s*:\s*(\[[\s\S]{50,3000}?\])/i,
      /"items"\s*:\s*(\[[\s\S]{100,4000}?\])\s*,\s*"reviewCount"/i,
    ];
    for (const pat of patterns) {
      const match = html.match(pat);
      if (match) {
        let jsonStr = match[1];
        // Fix common escapes
        jsonStr = jsonStr.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        const parsed = JSON.parse(jsonStr);
        const list = Array.isArray(parsed) ? parsed : (parsed.items || parsed.reviews || []);
        list.slice(0, 8).forEach((r: any) => {
          if (r && (r.rating || r.body || r.reviewText)) {
            results.push({
              rating: parseFloat(r.rating || r.stars || r.reviewRating) || null,
              title: cleanText(r.title || r.headline || r.reviewTitle),
              body: cleanText(r.body || r.text || r.reviewText || r.comment),
              author: cleanText(r.author || r.user || r.customerName || r.name),
              date: cleanText(r.date || r.createdAt || r.reviewDate),
              verifiedPurchase: !!(r.verified || r.verifiedPurchase || r.isVerified),
              helpfulVotes: parseInt(r.helpful || r.helpfulCount || r.votes || 0, 10) || null,
              photos: Array.isArray(r.photos) || Array.isArray(r.images) ? (r.photos || r.images) : [],
            });
          }
        });
        if (results.length > 0) break;
      }
    }
  } catch (e) {}
  return results;
}

export function parseReviewSummary(html: string) {
  const reviewCount = parseCountFromText(html.match(/(\d+)\s*Reviews/i)?.[1]);
  const rating = parseRating(html.match(/Rated\s+([\d.]+)\s*out of 5/i)?.[0] || html);
  return { reviewCount, rating };
}

