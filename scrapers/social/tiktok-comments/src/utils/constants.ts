/** TikTok web constants — ported from Video Studio engine/trends/providers/tiktok. */

export const TIKTOK_WEB_BASE = 'https://www.tiktok.com';

export const DEFAULT_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/** Unsigned — reliable without X-Gnarly / X-Bogus. */
export const SEARCH_PREVIEW_PATH = '/api/search/general/preview/';
export const SEARCH_USER_PREVIEW_PATH = '/api/search/user/preview/';
export const SEARCH_SUGGEST_GUIDE_PATH = '/api/search/suggest/guide/';
export const DISCOVER_PATH = '/node/share/discover';

/** Often need live signing (X-Bogus / msToken / X-Gnarly). */
export const SEARCH_ITEM_FULL_PATH = '/api/search/item/full/';
export const RELATED_ITEM_LIST_PATH = '/api/related/item_list/';
export const CHALLENGE_ITEM_LIST_PATH = '/api/challenge/item_list/';
export const CHALLENGE_DETAIL_PATH = '/api/challenge/detail/';
export const USER_DETAIL_PATH = '/api/user/detail/';
export const COMMENT_LIST_PATH = '/api/comment/list/';
export const ITEM_DETAIL_PATH = '/api/item/detail/';
export const USER_POST_PATH = '/api/post/item_list/';

export const DEFAULT_TIMEOUT_MS = 35_000;
export const MAX_SUGGESTIONS_PER_QUERY = 20;
export const MAX_VIDEOS_PER_QUERY = 30;
