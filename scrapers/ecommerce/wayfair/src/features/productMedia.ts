import type { ActorInput, RunContext } from '../types.js';
import type { WayfairHttpClient } from '../utils/httpClient.js';
import { nowIso } from '../utils/parsing.js';
import { buildWayfairUrl } from '../config/countries.js';
import { parseProductMedia } from '../parsers/productMedia.js';

export async function runProductMedia(input: ActorInput, client: WayfairHttpClient, ctx: RunContext) {
  const skus = ((input as any).mediaSkus || input.productSkus || []) as string[];
  if (!skus.length) {
    ctx.log.warning('Product Media enabled but no SKUs — skipping');
    return;
  }

  const country = (input.country || 'US') as any;
  const maxSkus = Math.min(skus.length, 10);

  for (const sku of skus.slice(0, maxSkus)) {
    const url = buildWayfairUrl(`/furniture/pdp/placeholder-${sku}.html`, country);
    ctx.log.info(`Product Media for ${sku}`);

    try {
      const { html, $ } = await client.fetchCheerio(url, { 
        country, 
        waitSelector: 'img, [class*="image"], h1',
        timeoutMs: 90000 
      });

      const media = parseProductMedia(html, $, sku);

      await ctx.pushData({
        featureType: 'product_media' as const,
        country,
        scrapedAt: nowIso(),
        url,
        sku: sku.toLowerCase(),
        media: {
          primary: media.primary,
          gallery: media.gallery,
          customerPhotos: media.customerPhotos,
          videos: media.videos,
        },
        totalImages: media.totalImages,
        customerPhotoCount: media.customerPhotoCount,
      } as any);

      ctx.log.info(`Media for ${sku}: ${media.gallery.length} gallery + ${media.customerPhotos.length} customer photos, ${media.videos.length} videos`);
    } catch (e: any) {
      ctx.log.warning(`Media for ${sku} failed: ${e.message}`);
    }
  }
}
