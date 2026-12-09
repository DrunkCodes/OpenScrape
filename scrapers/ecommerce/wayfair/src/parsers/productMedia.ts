import type { CheerioAPI } from 'cheerio';

export interface ParsedMedia {
  primary: string | null;
  gallery: string[];
  customerPhotos: string[];
  videos: string[];
  totalImages: number;
  customerPhotoCount: number | null;
}

/**
 * Rich media parser for Wayfair PDPs.
 * Focuses on high-quality product images, customer photos, and videos.
 * Avoids tiny icons and low-res assets.
 */
export function parseProductMedia(html: string, $: CheerioAPI, _sku: string): ParsedMedia {
  const gallery = new Set<string>();
  const customerPhotos = new Set<string>();
  const videos: string[] = [];

  // Helper to normalize and filter image URLs
  const addImage = (src: string | undefined, isCustomer = false) => {
    if (!src) return;
    let url = src;
    if (url.startsWith('//')) url = 'https:' + url;
    if (!url.includes('wfcdn.com') && !url.includes('wayfair')) return;

    // Skip very small icons / thumbnails (common in filters, swatches)
    if (/resize-h(1[0-9]|[2-5][0-9])-w(1[0-9]|[2-5][0-9])/i.test(url)) return;
    if (/\/im\/\d+\/[^/]*?(icon|thumb|swatch|badge|logo)/i.test(url)) return;

    // Prefer high-res versions when possible (remove or bump resize params)
    let clean = url.split(/[?#]/)[0];
    // Try to get a larger version by removing aggressive resize if present
    clean = clean.replace(/resize-h\d+-w\d+\^compr-r\d+\//i, '');

    if (clean.length < 40) return;

    if (isCustomer) {
      customerPhotos.add(clean);
    } else {
      gallery.add(clean);
    }
  };

  // Main product images - prefer those near product title or with SKU-like in URL/alt
  const mainArea = $('#main, .product-detail, [class*="pdp"], [data-test*="product"]').first();
  const mainImgs = mainArea.length ? mainArea.find('img') : $('img');

  mainImgs.each((_, el) => {
    const src = $(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-lazy') || '';
    const alt = ($(el).attr('alt') || '').toLowerCase();
    const parentClasses = $(el).parent().attr('class') || '';

    const isLikelyCustomer = 
      /customer|review|user|photo|uploaded/i.test(alt + ' ' + parentClasses) ||
      $(el).closest('[class*="review"], [class*="customer-photo"], [data-test*="review"]').length > 0;

    addImage(src, isLikelyCustomer);
  });

  // OG image + other meta
  const og = html.match(/property=["']og:image["'][^>]*content=["']([^"']+)["']/i);
  if (og) addImage(og[1]);

  const twitterImg = html.match(/name=["']twitter:image["'][^>]*content=["']([^"']+)["']/i);
  if (twitterImg) addImage(twitterImg[1]);

  // Look for JSON-LD or embedded product images
  const jsonLd = html.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi);
  if (jsonLd) {
    jsonLd.forEach(block => {
      try {
        const data = JSON.parse(block.replace(/<script[^>]*>|<\/script>/g, ''));
        const imgs = data.image || data.images || [];
        (Array.isArray(imgs) ? imgs : [imgs]).forEach((img: any) => {
          if (typeof img === 'string') addImage(img);
          else if (img && img.url) addImage(img.url);
        });
      } catch {}
    });
  }

  // Videos (often in meta or specific video tags / data attrs)
  $('video source, [data-video], [class*="video"]').each((_, el) => {
    const src = $(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-video-src');
    if (src && (src.includes('mp4') || src.includes('video') || src.includes('wayfair'))) {
      let v = src.startsWith('//') ? 'https:' + src : src;
      videos.push(v.split(/[?#]/)[0]);
    }
  });

  // Try to find video in embedded data
  const videoMatches = html.match(/https?:\/\/[^"'\s]+\.(?:mp4|webm|mov)[^"'\s]*/gi) || [];
  videoMatches.forEach(v => videos.push(v));

  // Customer photo count from text
  const customerPhotoCount = 
    parseInt((html.match(/(\d+)\s*(?:customer|user|uploaded)\s*photos?/i) || [])[1] || '0', 10) || null;

  const galleryArr = Array.from(gallery).slice(0, 30);
  const customerArr = Array.from(customerPhotos).slice(0, 20);

  // Primary is usually the first good gallery image or og
  const primary = galleryArr[0] || (og ? og[1] : null);

  return {
    primary: primary ? primary.split(/[?#]/)[0] : null,
    gallery: galleryArr,
    customerPhotos: customerArr,
    videos: Array.from(new Set(videos)).slice(0, 5),
    totalImages: galleryArr.length + customerArr.length,
    customerPhotoCount: customerPhotoCount || (customerArr.length > 0 ? customerArr.length : null),
  };
}
