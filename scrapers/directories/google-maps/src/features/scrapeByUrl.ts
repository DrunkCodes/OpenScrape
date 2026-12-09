import { runPlaceDetails } from './placeDetails.js';
import type { NormalizedInput, RunContext } from '../types.js';
import type { MapsClient } from '../utils/mapsClient.js';
import { isGoogleMapsUrl } from '../utils/url.js';

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: MapsClient,
    ctx: RunContext,
): Promise<void> {
    const urls = input.scrapeUrls.filter((url) => isGoogleMapsUrl(url));
    if (!urls.length) return;

    await runPlaceDetails(
        {
            ...input,
            enablePlaceDetails: true,
            placeUrls: urls,
        },
        client,
        ctx,
        'scrape_by_url',
    );
}