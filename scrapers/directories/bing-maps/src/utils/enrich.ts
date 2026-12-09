/**
 * Email / social enrichment for Bing Maps businesses.
 *
 * Wraps the hardened, dependency-free contact-discovery module used across our
 * scrapers (obfuscation-aware email extraction, scored contact-page discovery,
 * bounded parallel crawling).
 */

export {
    extractEmailsFromHtml,
    extractCandidateUrls,
    extractSocialLinks,
    mergeEmails,
    crawlSiteForEmails,
    crawlSiteForContacts,
    crawlSiteForEnrichment,
    type SiteFetch,
    type CrawlOptions,
} from './emailHunt.js';
