/** Flat enrichment fields merged into dataset records. */

export interface FlatEnrichFields {
    website?: string;
    websiteDomain?: string;
    websiteConfidence?: 'high' | 'medium' | 'low';
    websiteScore?: number;
    email?: string;
    emails?: string[];
    phone?: string;
    phones?: string[];
    socials?: Record<string, string>;
    linkedinUrl?: string;
    facebookUrl?: string;
    instagramUrl?: string;
    twitterUrl?: string;
    enrichmentSource?: string[];
    enrichmentErrors?: string[];
    enrichmentLevel?: string;
    enriched?: boolean;
    confidence?: string;
}
