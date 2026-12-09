import type { ActorInput } from './types.js';

export type { ActorInput };

/** Fully-normalized input after defaults are applied. */
export type NormalizedInput = ActorInput & {
    searchKeywords: string[];
    searchMaxResults: number;
    listingIds: string[];
    sellerIds: string[];
    closetMaxListings: number;
    closetCategories: string[];
    soldKeywords: string[];
    soldDaysBack: number;
    soldMaxItems: number;
    scrapeUrls: string[];
    scrapeMaxPages: number;
    webhookUrl: string;
    webhookFormat: 'json' | 'slack';
};

/** Logger shape shared by platform and local entry points. */
export interface RunLogger {
    info: (msg: string) => void;
    warning: (msg: string) => void;
    error: (msg: string) => void;
}
