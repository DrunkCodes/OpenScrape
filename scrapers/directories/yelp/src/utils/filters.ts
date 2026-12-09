import type {
    ActorInput,
    BusinessPostFilters,
    BusinessProfileCore,
    BusinessReviewRecord,
    BusinessSearchRecord,
    CategoryBrowseRecord,
    PhotoPostFilters,
    ReviewPostFilters,
} from '../types.js';
import type { BusinessPhotoRecord, EventsRecord } from '../types.js';
import type { ParsedEventItem } from '../parsers/events.js';

export type BusinessFilterRecord = Pick<
    BusinessProfileCore,
    | 'name'
    | 'rating'
    | 'reviewCount'
    | 'phone'
    | 'website'
    | 'email'
    | 'categories'
    | 'isClosed'
    | 'dataCompletenessScore'
> & {
    isAd?: boolean;
};

export interface FilterRejectReason {
    reason: string;
}

export class FilterStatsCounter {
    filteredOutCount = 0;
    passedCount = 0;
    private byReason: Record<string, number> = {};

    incrementFiltered(reason = 'unspecified'): void {
        this.filteredOutCount += 1;
        this.byReason[reason] = (this.byReason[reason] ?? 0) + 1;
    }

    incrementPassed(): void {
        this.passedCount += 1;
    }

    snapshot(): { filteredOutCount: number; passedCount: number; byReason: Record<string, number> } {
        return {
            filteredOutCount: this.filteredOutCount,
            passedCount: this.passedCount,
            byReason: { ...this.byReason },
        };
    }
}

export function createFilterStatsCounter(): FilterStatsCounter {
    return new FilterStatsCounter();
}

function normalizeCategory(value: string): string {
    return value.trim().toLowerCase();
}

function categoriesMatch(recordCategories: string[], filterCategories: string[]): boolean {
    const normalizedRecord = recordCategories.map(normalizeCategory);
    return filterCategories.some((cat) => normalizedRecord.includes(normalizeCategory(cat)));
}

/** Extract business post-filter settings from ActorInput. */
export function businessFiltersFromInput(input: ActorInput): BusinessPostFilters {
    return {
        filterMinRating: input.filterMinRating,
        filterMaxRating: input.filterMaxRating,
        filterMinReviewCount: input.filterMinReviewCount,
        filterMaxReviewCount: input.filterMaxReviewCount,
        filterRequirePhone: input.filterRequirePhone,
        filterRequireWebsite: input.filterRequireWebsite,
        filterRequireEmail: input.filterRequireEmail,
        filterExcludeClosed: input.filterExcludeClosed,
        filterExcludeAds: input.filterExcludeAds,
        filterCategoriesInclude: input.filterCategoriesInclude,
        filterCategoriesExclude: input.filterCategoriesExclude,
        filterMinCompletenessScore: input.filterMinCompletenessScore,
    };
}

/** Apply global post-scrape filters to a business row. Returns false if the record should be skipped. */
export function applyBusinessFilters(
    record: BusinessFilterRecord,
    filters: BusinessPostFilters,
    stats?: FilterStatsCounter,
): boolean {
    const minRating = filters.filterMinRating ?? 0;
    if (minRating > 0) {
        if (record.rating === null || record.rating < minRating) {
            stats?.incrementFiltered('min_rating');
            return false;
        }
    }

    const maxRating = filters.filterMaxRating ?? 5;
    if (maxRating < 5 && record.rating !== null && record.rating > maxRating) {
        stats?.incrementFiltered('max_rating');
        return false;
    }

    const minReviews = filters.filterMinReviewCount ?? 0;
    if (minReviews > 0) {
        if (record.reviewCount === null || record.reviewCount < minReviews) {
            stats?.incrementFiltered('min_review_count');
            return false;
        }
    }

    const maxReviews = filters.filterMaxReviewCount ?? 0;
    if (maxReviews > 0 && record.reviewCount !== null && record.reviewCount > maxReviews) {
        stats?.incrementFiltered('max_review_count');
        return false;
    }

    if (filters.filterRequirePhone && !record.phone?.trim()) {
        stats?.incrementFiltered('require_phone');
        return false;
    }

    if (filters.filterRequireWebsite && !record.website?.trim()) {
        stats?.incrementFiltered('require_website');
        return false;
    }

    if (filters.filterRequireEmail && !record.email?.trim()) {
        stats?.incrementFiltered('require_email');
        return false;
    }

    if (filters.filterExcludeClosed !== false && record.isClosed === true) {
        stats?.incrementFiltered('exclude_closed');
        return false;
    }

    if (filters.filterExcludeAds && record.isAd === true) {
        stats?.incrementFiltered('exclude_ads');
        return false;
    }

    const includeCats = filters.filterCategoriesInclude ?? [];
    if (includeCats.length > 0 && !categoriesMatch(record.categories ?? [], includeCats)) {
        stats?.incrementFiltered('categories_include');
        return false;
    }

    const excludeCats = filters.filterCategoriesExclude ?? [];
    if (excludeCats.length > 0 && categoriesMatch(record.categories ?? [], excludeCats)) {
        stats?.incrementFiltered('categories_exclude');
        return false;
    }

    const minScore = filters.filterMinCompletenessScore ?? 0;
    if (minScore > 0 && (record.dataCompletenessScore ?? 0) < minScore) {
        stats?.incrementFiltered('min_completeness_score');
        return false;
    }

    stats?.incrementPassed();
    return true;
}

function parseIsoDate(value: string): Date | null {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const date = new Date(trimmed);
    return Number.isNaN(date.getTime()) ? null : date;
}

function wordCount(text: string | null | undefined): number {
    if (!text?.trim()) return 0;
    return text.trim().split(/\s+/).length;
}

function containsKeyword(text: string | null | undefined, keywords: string[]): boolean {
    if (!text || !keywords.length) return false;
    const lower = text.toLowerCase();
    return keywords.some((kw) => lower.includes(kw.trim().toLowerCase()));
}

/** Extract review post-filter settings from ActorInput. */
export function reviewFiltersFromInput(input: ActorInput): ReviewPostFilters {
    return {
        reviewsDateFrom: input.reviewsDateFrom,
        reviewsDateTo: input.reviewsDateTo,
        reviewsMinWordCount: input.reviewsMinWordCount,
        reviewsKeywordsInclude: input.reviewsKeywordsInclude,
        reviewsKeywordsExclude: input.reviewsKeywordsExclude,
        reviewsEliteOnly: input.reviewsEliteOnly,
        reviewsWithPhotosOnly: input.reviewsWithPhotosOnly,
        reviewsWithTextOnly: input.reviewsWithTextOnly,
        reviewsMinRating: input.reviewsMinRating,
        reviewsMaxRating: input.reviewsMaxRating,
    };
}

/** Apply post-scrape filters to a review row. Returns false if the review should be skipped. */
export function applyReviewFilters(
    review: Pick<
        BusinessReviewRecord,
        'rating' | 'text' | 'date' | 'photos' | 'isElite'
    >,
    filters: ReviewPostFilters,
    stats?: FilterStatsCounter,
): boolean {
    const minStars = filters.reviewsMinRating ?? 0;
    if (minStars > 0 && review.rating < minStars) {
        stats?.incrementFiltered('review_min_rating');
        return false;
    }

    const maxStars = filters.reviewsMaxRating ?? 5;
    if (maxStars < 5 && review.rating > maxStars) {
        stats?.incrementFiltered('review_max_rating');
        return false;
    }

    if (filters.reviewsWithTextOnly !== false && !review.text?.trim()) {
        stats?.incrementFiltered('review_text_only');
        return false;
    }

    const minWords = filters.reviewsMinWordCount ?? 0;
    if (minWords > 0 && wordCount(review.text) < minWords) {
        stats?.incrementFiltered('review_min_word_count');
        return false;
    }

    if (filters.reviewsWithPhotosOnly && (!review.photos || review.photos.length === 0)) {
        stats?.incrementFiltered('review_photos_only');
        return false;
    }

    if (filters.reviewsEliteOnly && review.isElite !== true) {
        stats?.incrementFiltered('review_elite_only');
        return false;
    }

    const dateFrom = parseIsoDate(filters.reviewsDateFrom ?? '');
    if (dateFrom && review.date) {
        const reviewDate = parseIsoDate(review.date);
        if (reviewDate && reviewDate < dateFrom) {
            stats?.incrementFiltered('review_date_from');
            return false;
        }
    }

    const dateTo = parseIsoDate(filters.reviewsDateTo ?? '');
    if (dateTo && review.date) {
        const reviewDate = parseIsoDate(review.date);
        if (reviewDate && reviewDate > dateTo) {
            stats?.incrementFiltered('review_date_to');
            return false;
        }
    }

    const includeKw = filters.reviewsKeywordsInclude ?? [];
    if (includeKw.length > 0 && !containsKeyword(review.text, includeKw)) {
        stats?.incrementFiltered('review_keywords_include');
        return false;
    }

    const excludeKw = filters.reviewsKeywordsExclude ?? [];
    if (excludeKw.length > 0 && containsKeyword(review.text, excludeKw)) {
        stats?.incrementFiltered('review_keywords_exclude');
        return false;
    }

    stats?.incrementPassed();
    return true;
}

/** Extract photo post-filter settings from ActorInput. */
export function photoFiltersFromInput(input: ActorInput): PhotoPostFilters {
    return {
        photosDateFrom: input.photosDateFrom,
        photosDateTo: input.photosDateTo,
        photosCategory: input.photosCategory,
        photosWithCaptionOnly: input.photosWithCaptionOnly,
    };
}

/** Apply post-scrape filters to a photo row. Returns false if the photo should be skipped. */
export function applyPhotoFilters(
    photo: Pick<BusinessPhotoRecord, 'caption' | 'uploadDate' | 'category'>,
    filters: PhotoPostFilters,
    stats?: FilterStatsCounter,
): boolean {
    if (filters.photosWithCaptionOnly && !photo.caption?.trim()) {
        stats?.incrementFiltered('photo_caption_only');
        return false;
    }

    const dateFrom = parseIsoDate(filters.photosDateFrom ?? '');
    if (dateFrom && photo.uploadDate) {
        const uploadDate = parseIsoDate(photo.uploadDate);
        if (uploadDate && uploadDate < dateFrom) {
            stats?.incrementFiltered('photo_date_from');
            return false;
        }
    }

    const dateTo = parseIsoDate(filters.photosDateTo ?? '');
    if (dateTo && photo.uploadDate) {
        const uploadDate = parseIsoDate(photo.uploadDate);
        if (uploadDate && uploadDate > dateTo) {
            stats?.incrementFiltered('photo_date_to');
            return false;
        }
    }

    const categoryFilter = filters.photosCategory?.trim();
    if (categoryFilter && categoryFilter !== 'all' && photo.category) {
        const normalizedFilter = categoryFilter.toLowerCase();
        const normalizedPhoto = photo.category.toLowerCase();
        const aliasMap: Record<string, string> = {
            inside: 'interior',
        };
        const expected = aliasMap[normalizedFilter] ?? normalizedFilter;
        if (normalizedPhoto !== expected && normalizedPhoto !== normalizedFilter) {
            stats?.incrementFiltered('photo_category');
            return false;
        }
    }

    stats?.incrementPassed();
    return true;
}

/** Post-scrape filters for event rows. */
export interface EventPostFilters {
    eventsDateFrom?: string;
    eventsDateTo?: string;
    eventsFreeOnly?: boolean;
    eventsCategory?: string;
    eventsKeywordsInclude?: string[];
}

/** Extract event post-filter settings from ActorInput. */
export function eventFiltersFromInput(input: ActorInput): EventPostFilters {
    return {
        eventsDateFrom: input.eventsDateFrom,
        eventsDateTo: input.eventsDateTo,
        eventsFreeOnly: input.eventsFreeOnly,
        eventsCategory: input.eventsCategory,
        eventsKeywordsInclude: input.eventsKeywordsInclude,
    };
}

function compareEventDates(left: string, right: string): number {
    const leftDate = parseIsoDate(left);
    const rightDate = parseIsoDate(right);
    if (leftDate && rightDate) return leftDate.getTime() - rightDate.getTime();
    return left.localeCompare(right);
}

/** Apply post-scrape filters to an event row. Returns false if the event should be skipped. */
export function applyEventFilters(
    event: Pick<
        ParsedEventItem | EventsRecord,
        'title' | 'description' | 'date' | 'isFree' | 'category'
    >,
    filters: EventPostFilters,
    stats?: FilterStatsCounter,
): boolean {
    if (filters.eventsFreeOnly && event.isFree === false) {
        stats?.incrementFiltered('event_free_only');
        return false;
    }

    if (filters.eventsCategory?.trim()) {
        const needle = filters.eventsCategory.trim().toLowerCase();
        if (!event.category?.toLowerCase().includes(needle)) {
            stats?.incrementFiltered('event_category');
            return false;
        }
    }

    const keywords = filters.eventsKeywordsInclude ?? [];
    if (keywords.length) {
        const haystack = `${event.title} ${event.description ?? ''}`.toLowerCase();
        if (!keywords.some((keyword) => haystack.includes(keyword.trim().toLowerCase()))) {
            stats?.incrementFiltered('event_keywords_include');
            return false;
        }
    }

    if (filters.eventsDateFrom?.trim() && event.date) {
        if (compareEventDates(event.date, filters.eventsDateFrom.trim()) < 0) {
            stats?.incrementFiltered('event_date_from');
            return false;
        }
    }

    if (filters.eventsDateTo?.trim() && event.date) {
        if (compareEventDates(event.date, filters.eventsDateTo.trim()) > 0) {
            stats?.incrementFiltered('event_date_to');
            return false;
        }
    }

    stats?.incrementPassed();
    return true;
}

/** Convenience: filter search/category rows with typed extras. */
export function applyBusinessListFilters(
    record: BusinessSearchRecord | CategoryBrowseRecord,
    filters: BusinessPostFilters,
    stats?: FilterStatsCounter,
): boolean {
    return applyBusinessFilters(record, filters, stats);
}
