/**
 * Yelp persisted GraphQL query hashes (documentId).
 * Update from DevTools → Network → gql/batch when Yelp rotates hashes.
 */

export const YELP_GRAPHQL_BATCH_URL = 'https://www.yelp.com/gql/batch';

export const GRAPHQL_OPERATION_NAMES = {
    GetBusinessReviewFeed: 'GetBusinessReviewFeed',
    GetLocalBusinessJsonLinkedData: 'GetLocalBusinessJsonLinkedData',
    GetBizPhotosMediaGrid: 'GetBizPhotosMediaGrid',
} as const;

export type GraphQLOperationName = (typeof GRAPHQL_OPERATION_NAMES)[keyof typeof GRAPHQL_OPERATION_NAMES];

/**
 * Known persisted-query IDs for GetLocalBusinessJsonLinkedData (encBizId variables).
 * Apify public scrapers reference `19c1538e…b2e1` — full hash not published; capture via DevTools if primary fails.
 * HTML/Apollo fallback in businessDetails parser when all candidates fail.
 */
export const BUSINESS_DETAILS_DOCUMENT_ID_CANDIDATES = [
    /** hugo-cms — encBizId + optional fetchMergedPrimaryAttributes */
    'fef220503306ae8dc88ec06e8ec118e326e8856b4cbbe13fedcfe4108ef4b5418',
] as const;

/**
 * GetBizPhotosMediaGrid — verified 2026-07 (gondola-biz-photos / DevTools on biz_photos page).
 * Fallback: extractDocumentIdFromHtml(html, GetBizPhotosMediaGrid).
 */
export const BUSINESS_PHOTOS_DOCUMENT_ID_CANDIDATES = [
    '661349bc208587b9032cbbc439f980474de7624deab04681f169c49b36e52a16',
] as const;

export const GRAPHQL_DOCUMENT_IDS: Record<GraphQLOperationName, string> = {
    /** Review feed — verified 2026-07-19 via live XHR capture (yelp.fr gateway) */
    GetBusinessReviewFeed: '3f228e10a2b414be55630b2a8958175b588a4024a14a4e63b466052c378aff5a',
    /** Primary business JSON-LD GraphQL — see BUSINESS_DETAILS_DOCUMENT_ID_CANDIDATES */
    GetLocalBusinessJsonLinkedData: BUSINESS_DETAILS_DOCUMENT_ID_CANDIDATES[0],
    /** Business photo gallery grid — see BUSINESS_PHOTOS_DOCUMENT_ID_CANDIDATES */
    GetBizPhotosMediaGrid: BUSINESS_PHOTOS_DOCUMENT_ID_CANDIDATES[0],
};

/** Extract a documentId for an operation from embedded page scripts (Apollo bundle / inline batch hints). */
export function extractDocumentIdFromHtml(
    html: string,
    operationName: GraphQLOperationName = GRAPHQL_OPERATION_NAMES.GetLocalBusinessJsonLinkedData,
): string | null {
    const opPattern = operationName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const paired = new RegExp(
        `"operationName"\\s*:\\s*"${opPattern}"[\\s\\S]{0,400}?"documentId"\\s*:\\s*"([a-f0-9]{64})"`,
        'i',
    );
    const reverse = new RegExp(
        `"documentId"\\s*:\\s*"([a-f0-9]{64})"[\\s\\S]{0,400}?"operationName"\\s*:\\s*"${opPattern}"`,
        'i',
    );

    const match = html.match(paired) ?? html.match(reverse);
    if (match?.[1]) return match[1];

    if (operationName === GRAPHQL_OPERATION_NAMES.GetLocalBusinessJsonLinkedData) {
        for (const candidate of BUSINESS_DETAILS_DOCUMENT_ID_CANDIDATES) {
            if (html.includes(candidate)) return candidate;
        }
    }

    if (operationName === GRAPHQL_OPERATION_NAMES.GetBizPhotosMediaGrid) {
        for (const candidate of BUSINESS_PHOTOS_DOCUMENT_ID_CANDIDATES) {
            if (html.includes(candidate)) return candidate;
        }
    }

    return null;
}

export function getDocumentId(operationName: GraphQLOperationName): string {
    const id = GRAPHQL_DOCUMENT_IDS[operationName];
    if (!id || id === 'TBD') {
        throw new Error(
            `GraphQL documentId for ${operationName} is not configured. ` +
                'Capture it from DevTools → Network → gql/batch and update graphqlOperations.ts.',
        );
    }
    return id;
}

export function getBusinessDetailsDocumentIds(html?: string): string[] {
    const ids = new Set<string>(BUSINESS_DETAILS_DOCUMENT_ID_CANDIDATES);
    const extracted = html ? extractDocumentIdFromHtml(html) : null;
    if (extracted) ids.add(extracted);
    return [...ids];
}

export function getBusinessPhotosDocumentIds(html?: string): string[] {
    const ids = new Set<string>(BUSINESS_PHOTOS_DOCUMENT_ID_CANDIDATES);
    const extracted = html
        ? extractDocumentIdFromHtml(html, GRAPHQL_OPERATION_NAMES.GetBizPhotosMediaGrid)
        : null;
    if (extracted) ids.add(extracted);
    return [...ids];
}
