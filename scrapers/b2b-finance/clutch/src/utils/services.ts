/**
 * Curated catalogue of the directory's most-browsed services.
 *
 * The Console renders these as suggestions with friendly titles while still
 * accepting any service the user types, so a buyer never has to know a slug
 * to get started — and power users can reach any niche.
 */
export interface ServiceOption {
    /** Directory service path, e.g. `agencies/digital-marketing`. */
    value: string;
    /** Human label shown in the Console dropdown. */
    title: string;
}

export const SERVICE_CATALOG: readonly ServiceOption[] = [
    { value: 'developers', title: 'Software Development Companies' },
    { value: 'web-developers', title: 'Web Developers' },
    { value: 'app-developers', title: 'App Developers' },
    { value: 'directory/mobile-application-developers', title: 'Mobile App Developers' },
    { value: 'web-designers', title: 'Web Designers' },
    { value: 'seo-firms', title: 'SEO Firms' },
    { value: 'pr-firms', title: 'PR Firms' },
    { value: 'hr', title: 'HR Firms' },
    { value: 'accounting', title: 'Accounting Firms' },
    { value: 'consulting', title: 'Consulting Firms' },
    { value: 'bpo', title: 'BPO Companies' },
    { value: 'call-centers', title: 'Call Centers' },
    { value: 'real-estate', title: 'Real Estate Firms' },
    { value: 'agencies', title: 'Marketing & Creative Agencies' },
    { value: 'agencies/creative', title: 'Creative Agencies' },
    { value: 'agencies/digital-marketing', title: 'Digital Marketing Agencies' },
    { value: 'agencies/digital-design', title: 'Digital Design Agencies' },
    { value: 'agencies/ui-ux', title: 'UI/UX Design Agencies' },
    { value: 'agencies/branding', title: 'Branding Agencies' },
    { value: 'agencies/logo-designers', title: 'Logo Designers' },
    { value: 'agencies/graphic-designers', title: 'Graphic Designers' },
    { value: 'agencies/social-media-marketing', title: 'Social Media Marketing Agencies' },
    { value: 'agencies/content-marketing', title: 'Content Marketing Agencies' },
    { value: 'agencies/ppc', title: 'PPC Agencies' },
    { value: 'agencies/sem', title: 'SEM Agencies' },
    { value: 'agencies/app-marketing', title: 'App Marketing Agencies' },
    { value: 'agencies/media-buying', title: 'Media Buying Agencies' },
    { value: 'agencies/video-production', title: 'Video Production Agencies' },
    { value: 'agencies/event', title: 'Event Marketing Agencies' },
    { value: 'it-services', title: 'IT Services Companies' },
    { value: 'it-services/cloud', title: 'Cloud Consultants' },
    { value: 'it-services/cybersecurity', title: 'Cybersecurity Companies' },
    { value: 'it-services/msp', title: 'Managed Service Providers' },
    { value: 'it-services/analytics', title: 'Analytics Companies' },
    { value: 'it-services/staff-augmentation', title: 'Staff Augmentation Companies' },
] as const;

/**
 * Best-matching catalogue entry for a service path.
 *
 * Matching is on path segments, never a substring: `agencies/digital-marketing`
 * must not be reported as `agencies/design`.
 */
export function lookupServiceTitle(service: string): string | undefined {
    const needle = service.replace(/^\/+|\/+$/g, '').toLowerCase();
    return SERVICE_CATALOG.find((option) => option.value === needle)?.title;
}
