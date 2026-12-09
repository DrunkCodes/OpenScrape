import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ActorInput, RunContext } from '../types.js';
import type { WalmartHttpClient } from '../utils/httpClient.js';
import { itemIdsFromInput } from '../normalizeInput.js';
import { buildWalmartUrl } from '../config/countries.js';
import { extractItemIdFromUrl } from '../utils/parsing.js';
import { parseProductDetailsPage, countPopulatedDetailFields } from '../parsers/productDetails.js';
import { walmartRetryDelayMs } from '../utils/walmart.js';

const DEBUG_DIR = 'output/debug-html';
try { mkdirSync(DEBUG_DIR, { recursive: true }); } catch {}

function hasValidProductShell(html: string, pageTitle: string): boolean {
    return html.includes('__NEXT_DATA__') && !/robot or human/i.test(pageTitle);
}

export async function runProductDetails(
    input: ActorInput,
    client: WalmartHttpClient,
    ctx: RunContext,
): Promise<void> {
    const country = (input.country ?? 'US') as 'US' | 'CA';
    const ids = (input.itemIds?.length ? input.itemIds : itemIdsFromInput(input)) || [];

    const urlIds = (input.productUrls || []).map((u: string) => extractItemIdFromUrl(u)).filter(Boolean) as string[];
    const allIds = [...new Set([...ids, ...urlIds])].slice(0, 30);

    if (!allIds.length) {
        ctx.log.warning('Product Details enabled but no valid itemIds/productUrls — skipping');
        return;
    }

    await client.warmSession(country);

    ctx.log.info(`Product Details: ${allIds.length} itemId(s) on ${country}`);

    for (const id of allIds) {
        const url = (input.productUrls || []).find((u: string) => extractItemIdFromUrl(u) === id) || buildWalmartUrl(`/ip/${id}`, country);

        ctx.log.info(`Fetching details for ${id}`);

        try {
            let html = '';
            let $ = (await import('cheerio')).load('');

            const fetchOnce = () =>
                client.fetchCheerio(url, {
                    country,
                    waitSelector: 'h1, [data-automation-id="product-title"], script#__NEXT_DATA__',
                    useAdvancedLoad: true,
                    forceDesktop: true,
                    maxRetries: 3,
                });

            const maxRounds = 3;
            for (let round = 1; round <= maxRounds; round++) {
                if (round > 1) {
                    const delay = walmartRetryDelayMs(round - 1);
                    ctx.log.warning(`PDP blocked for ${id} — cooldown ${Math.round(delay / 1000)}s then retry ${round}/${maxRounds}`);
                    await new Promise((r) => setTimeout(r, delay));
                }

                ({ html, $ } = await fetchOnce());
                const title = inferPageTitle(html, $);
                if (hasValidProductShell(html, title)) break;
            }

            if (!hasValidProductShell(html, inferPageTitle(html, $))) {
                ctx.log.warning(`Blocked or empty PDP shell for ${id} — skipping`);
                continue;
            }

            const safeId = id.replace(/[^a-z0-9]/gi, '');
            const debugFile = join(DEBUG_DIR, `details-${safeId}-${Date.now()}.html`);
            try { writeFileSync(debugFile, html); } catch {}

            const record = parseProductDetailsPage(html, $, id, country, url);
            const fieldCount = countPopulatedDetailFields(record);

            const isJunkTitle = !record.title ||
                /placeholder|ab test|3grid|boostmodule|FETCH_FAILED/i.test(record.title);
            const hasCoreData = Boolean(record.price || record.brand || (record.imageUrls?.length ?? 0) >= 2);
            const hasRichData = fieldCount >= 20 &&
                Object.keys(record.specifications ?? {}).length >= 3;

            if (isJunkTitle || !hasCoreData) {
                ctx.log.warning(
                    `Low quality extraction for ${id} (title: ${record.title?.substring(0, 40) || 'n/a'}, fields: ${fieldCount}). Skipping push.`,
                );
            } else {
                await ctx.pushData(record);
                ctx.log.info(
                    `Product Details pushed for ${id} — ${fieldCount} fields, ${Object.keys(record.specifications ?? {}).length} specs, ${record.variants?.length ?? 0} variants${hasRichData ? ' (rich)' : ''}`,
                );
            }
            ctx.log.info(`  Saved raw HTML to ${debugFile} (has __NEXT_DATA__: ${html.includes('__NEXT_DATA__')})`);
        } catch (e: any) {
            ctx.log.warning(`Details for ${id} failed: ${e.message || e}`);
        }
    }

    ctx.log.info('Product Details: completed (rich parser)');
}

function inferPageTitle(html: string, $: ReturnType<typeof import('cheerio').load>): string {
    return $('title').text() || html.match(/<title[^>]*>([^<]+)/i)?.[1] || '';
}
