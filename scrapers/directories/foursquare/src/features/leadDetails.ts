import type { PlaceRecord } from '../types.js';
import type { FoursquareDataSource } from '../utils/foursquareClient.js';
import { crawlSiteForContacts } from '../utils/emailHunt.js';
import { refreshTags } from '../utils/mapping.js';

const CRAWL_PAGES = 4;
const CRAWL_CONCURRENCY = 4;
const CRAWL_DEADLINE_MS = 12_000;

/**
 * Visit a place's own website and add the contact details it publishes there —
 * extra emails, phone numbers and social profiles. Everything is ADDED to the
 * same row; a website that cannot be read simply leaves the row as it was.
 */
export async function enrichLeadDetails(
    record: PlaceRecord,
    client: FoursquareDataSource,
): Promise<{ emailsFound: number; websitesChecked: number }> {
    const website = record.website?.trim();
    if (!website) return { emailsFound: 0, websitesChecked: 0 };

    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
        const contacts = await Promise.race([
            crawlSiteForContacts((url) => client.fetchWebsiteHtml(url), website, {
                maxCandidates: CRAWL_PAGES,
                concurrency: CRAWL_CONCURRENCY,
            }),
            new Promise<null>((resolve) => {
                deadline = setTimeout(() => resolve(null), CRAWL_DEADLINE_MS);
            }),
        ]);

        if (!contacts) return { emailsFound: 0, websitesChecked: 1 };

        if (contacts.emails.length) {
            record.emails = Array.from(new Set([...(record.emails ?? []), ...contacts.emails]));
            if (!record.email) record.email = contacts.emails[0];
        }
        if (contacts.socials.length) {
            record.socials = Array.from(new Set([...(record.socials ?? []), ...contacts.socials]));
        }
        if (!record.phone && contacts.phones.length) {
            record.phone = contacts.phones[0];
        }

        refreshTags(record);
        return { emailsFound: contacts.emails.length, websitesChecked: 1 };
    } catch {
        return { emailsFound: 0, websitesChecked: 1 };
    } finally {
        if (deadline) clearTimeout(deadline);
    }
}
