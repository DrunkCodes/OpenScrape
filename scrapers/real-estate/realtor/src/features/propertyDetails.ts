import { RealtorClient } from '../utils/client.js';
import { parsePropertyDetail } from '../parsers/propertyDetail.js';
import type { PropertyDetailInput, PropertyDetail, RunContext } from '../types.js';

const BASE_URL = 'https://www.realtor.com';

export async function runPropertyDetails(
    input: PropertyDetailInput,
    client: RealtorClient,
    ctx: RunContext,
): Promise<void> {
    const urls: string[] = [];
    if (input.url) {
        urls.push(input.url);
    } else if (input.propertyId) {
        urls.push(`${BASE_URL}/realestateandhomes-detail/${input.propertyId}`);
    }

    ctx.log.info(`Fetching ${urls.length} property detail(s)`);

    for (const url of urls) {
        try {
            const { html } = await client.fetchPageData(url);
            const detail = parsePropertyDetail(html, url);
            if (detail) {
                await ctx.pushData(detail as unknown as Record<string, unknown>, detail.propertyId);
                ctx.log.info(`Parsed: ${detail.address.street}, ${detail.address.city}`);
            } else {
                ctx.log.warning(`Could not parse property: ${url}`);
            }
        } catch (err: any) {
            ctx.log.error(`Failed to fetch property ${url}: ${err.message}`);
        }

        if (urls.length > 1) {
            await new Promise((r) => setTimeout(r, 1000 + Math.random() * 500));
        }
    }

    ctx.log.info(`Property details complete: ${urls.length} URL(s) processed`);
}