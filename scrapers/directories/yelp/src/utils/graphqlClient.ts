import type { ReviewsConfidence, ReviewsSortBy } from '../types.js';
import {
    getDocumentId,
    GRAPHQL_OPERATION_NAMES,
    type GraphQLOperationName,
} from '../config/graphqlOperations.js';

export interface GraphQLOperationPayload {
    operationName: string;
    variables: Record<string, unknown>;
    extensions: {
        operationType: 'query' | 'mutation';
        documentId: string;
    };
}

export interface ReviewFeedOptions {
    reviewsPerPage?: number;
    sortBy?: ReviewsSortBy;
    languageCode?: string;
    ratings?: number[];
    minConfidenceLevel?: ReviewsConfidence;
    after?: string;
    offset?: number;
    /** Global visitor id from the `wdi` cookie (required by current review op). */
    guv?: string;
}

export interface PhotoGalleryOptions {
    resultsPerPage?: number;
    selectedTab?: string | null;
    after?: string | null;
    searchQuery?: string;
    fetchSearchResults?: boolean;
    documentId?: string;
}

export interface GraphQLResponseItem<T = unknown> {
    data?: T;
    errors?: Array<{ message: string; path?: string[] }>;
    extensions?: Record<string, unknown>;
}

export function encodeReviewOffset(offset: number): string {
    return Buffer.from(JSON.stringify({ version: 1, type: 'offset', offset })).toString('base64');
}

export function buildBatchPayload(operations: GraphQLOperationPayload[]): GraphQLOperationPayload[] {
    return operations;
}

export function buildReviewFeedPayload(encBizId: string, options: ReviewFeedOptions = {}): GraphQLOperationPayload {
    const {
        reviewsPerPage = 10,
        sortBy = 'DATE_DESC',
        languageCode = 'en',
        ratings = [5, 4, 3, 2, 1],
        minConfidenceLevel = 'HIGH_CONFIDENCE',
        after,
        offset,
        guv = '',
    } = options;

    // Variable shape verified 2026-07-19 from live yelp.fr XHR capture.
    const variables: Record<string, unknown> = {
        eliteAllStarSourceFlow: 'biz_page_review_feed',
        fetchMediaReviewContent: false,
        encBizId,
        reviewsPerPage,
        selectedReviewEncId: '',
        hasSelectedReview: false,
        sortBy,
        ratings,
        queryText: '',
        isSearching: false,
        after: after ?? (offset && offset > 0 ? encodeReviewOffset(offset) : null),
        isTranslating: false,
        translateLanguageCode: languageCode,
        reactionsSourceFlow: 'businessPageReviewSection',
        guv,
        minConfidenceLevel,
        highlightType: '',
        highlightIdentifier: '',
        isHighlighting: false,
    };

    return {
        operationName: GRAPHQL_OPERATION_NAMES.GetBusinessReviewFeed,
        variables,
        extensions: {
            operationType: 'query',
            documentId: getDocumentId(GRAPHQL_OPERATION_NAMES.GetBusinessReviewFeed),
        },
    };
}

export function buildPhotoGalleryPayload(
    businessEncidOrAlias: string,
    options: PhotoGalleryOptions = {},
): GraphQLOperationPayload {
    const {
        resultsPerPage = 30,
        selectedTab = 'all',
        after,
        searchQuery = '',
        fetchSearchResults = false,
        documentId,
    } = options;

    const variables: Record<string, unknown> = {
        businessEncidOrAlias,
        userEncid: '',
        isUserFiltered: false,
        resultsPerPage,
        after: after ?? null,
        reactionsSourceFlow: 'bizPhotosPage',
        searchQuery,
        fetchSearchResults,
        selectedTab: selectedTab ?? 'all',
        fetchTabResults: true,
        fetchOrderedMediaItems: true,
        fetchMediaReviewContent: false,
    };

    return {
        operationName: GRAPHQL_OPERATION_NAMES.GetBizPhotosMediaGrid,
        variables,
        extensions: {
            operationType: 'query',
            documentId:
                documentId ?? getDocumentId(GRAPHQL_OPERATION_NAMES.GetBizPhotosMediaGrid),
        },
    };
}

export function buildBusinessDetailsPayload(
    encBizId: string,
    options: { documentId?: string; fetchMergedPrimaryAttributes?: boolean } = {},
): GraphQLOperationPayload {
    const variables: Record<string, unknown> = { encBizId };
    if (options.fetchMergedPrimaryAttributes) {
        variables.fetchMergedPrimaryAttributes = true;
    }

    return {
        operationName: GRAPHQL_OPERATION_NAMES.GetLocalBusinessJsonLinkedData,
        variables,
        extensions: {
            operationType: 'query',
            documentId:
                options.documentId ??
                getDocumentId(GRAPHQL_OPERATION_NAMES.GetLocalBusinessJsonLinkedData),
        },
    };
}

export function parseGraphQLResponse<T = unknown>(
    body: unknown,
    operationName?: GraphQLOperationName,
): GraphQLResponseItem<T> {
    if (Array.isArray(body)) {
        if (operationName) {
            const match = body.find(
                (item) =>
                    item &&
                    typeof item === 'object' &&
                    'data' in item &&
                    (item as { extensions?: { operationName?: string } }).extensions?.operationName === operationName,
            );
            if (match) return match as GraphQLResponseItem<T>;
        }
        const first = body[0];
        if (first && typeof first === 'object') {
            return first as GraphQLResponseItem<T>;
        }
        return { data: undefined, errors: [{ message: 'Empty GraphQL batch response' }] };
    }

    if (body && typeof body === 'object') {
        return body as GraphQLResponseItem<T>;
    }

    return { data: undefined, errors: [{ message: 'Invalid GraphQL response format' }] };
}

export function assertGraphQLSuccess<T>(response: GraphQLResponseItem<T>, context: string): T {
    if (response.errors?.length) {
        const messages = response.errors.map((e) => e.message).join('; ');
        throw new Error(`GraphQL error (${context}): ${messages}`);
    }
    if (response.data === undefined || response.data === null) {
        throw new Error(`GraphQL response missing data (${context})`);
    }
    return response.data;
}
