import type { LaunchOptions } from 'playwright';
import type { Page } from 'playwright';

/** Realistic Chrome UA — reduces headless fingerprint mismatches on Walmart. */
export const WALMART_USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** Mobile UA (iOS Safari style) — sometimes bypasses desktop-focused protections better. */
export const WALMART_MOBILE_USER_AGENT =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

/** Chromium flags that reduce automation signals for PerimeterX / HUMAN Security. */
export const WALMART_CHROMIUM_ARGS = [
    '--disable-blink-features=AutomationControlled',
    '--disable-dev-shm-usage',
    '--no-sandbox',
    '--disable-infobars',
    '--window-size=1920,1080',
    '--start-maximized',
    '--disable-extensions',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-popup-blocking',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
];

export function getWalmartLaunchOptions(headless: boolean, mobile = false): LaunchOptions {
    const args = [...WALMART_CHROMIUM_ARGS];
    if (mobile) {
        args.push('--user-agent=' + WALMART_MOBILE_USER_AGENT);
    }
    return {
        headless,
        args,
    };
}

export type WalmartLoadStrategy = 'zenrows' | 'in_page_fetch' | 'category_navigation' | 'search_navigation' | 'search_referer' | 'popular_warm_direct' | 'google_referer_direct' | 'extra_human_direct' | 'direct_navigation' | 'mobile_direct';

/**
 * Walmart bot/challenge markers (Akamai + HUMAN Security / PerimeterX).
 * Avoid generic "perimeterx" in logs if possible — Walmart CSP often lists related domains.
 */
export function isWalmartBlocked(html: string, pageTitle: string, pageUrl?: string): boolean {
    const title = pageTitle.toLowerCase();
    const lower = html.toLowerCase();
    const url = (pageUrl ?? '').toLowerCase();

    if (url.includes('/blocked')) return true;
    if (title.includes('robot or human')) return true;
    if (lower.includes('activate and hold the button')) return true;
    if (lower.includes('verify you are human')) return true;
    if (title.includes('access denied') && url.includes('walmart.com')) return true;
    if (lower.includes('press & hold') && lower.includes('button')) return true;

    return false;
}

export function walmartProductUrl(input: string): string {
    // Accept full URL or just id
    const itemIdMatch = input.match(/\/(\d{6,})(?:\?|$|\/|#)/) || input.match(/^(\d{6,})$/);
    const id = itemIdMatch ? itemIdMatch[1] : null;
    if (id) {
        return `https://www.walmart.com/ip/${id}`;
    }
    return input.startsWith('http') ? input : `https://www.walmart.com/ip/${input}`;
}

export function walmartRetryDelayMs(retryCount: number): number {
    return 6_000 + retryCount * 4_000 + Math.floor(Math.random() * 3_000);
}

function humanDelay(minMs: number, maxMs: number): Promise<void> {
    const ms = minMs + Math.floor(Math.random() * (maxMs - minMs + 1));
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Apply browser fingerprint tweaks + headers before Walmart navigation. */
export async function prepareWalmartPage(page: Page, country: 'US' | 'CA' = 'US', mobile = false): Promise<void> {
    if (mobile) {
        await page.setViewportSize({ width: 390, height: 844 }); // typical iPhone
        // UA is best set at context creation or via headers; avoid page.setUserAgent for compatibility
    } else {
        await page.setViewportSize({ width: 1920, height: 1080 });
    }

    const locale = country === 'CA' ? 'en-CA,en;q=0.9' : 'en-US,en;q=0.9';
    const ua = mobile ? WALMART_MOBILE_USER_AGENT : WALMART_USER_AGENT;

    await page.setExtraHTTPHeaders({
        'Accept-Language': locale,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        Referer: country === 'CA' ? 'https://www.walmart.ca/' : 'https://www.walmart.com/',
        'User-Agent': ua,
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'same-origin',
        'Sec-Ch-Ua': mobile ? '"Not/A)Brand";v="8", "Chromium";v="126"' : '"Google Chrome";v="131", "Chromium";v="131", "Not A(Brand";v="24"',
        'Sec-Ch-Ua-Mobile': mobile ? '?1' : '?0',
        'Sec-Ch-Ua-Platform': mobile ? '"iOS"' : '"Windows"',
    });

    // Stealth: hide webdriver + common signals
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        // @ts-ignore
        window.navigator.chrome = { runtime: {} };
        Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
    }).catch(() => {});

    // Quick cookie/consent accept if present early
    page.locator('button:has-text("Accept"), [data-automation-id="agree-button"], button[aria-label*="cookie"]').first()
        .click({ timeout: 2500 }).catch(() => {});
}

async function warmWalmartHomepage(page: Page, country: 'US' | 'CA' = 'US', mobile = false): Promise<void> {
    const home = country === 'CA' ? 'https://www.walmart.ca/' : 'https://www.walmart.com/';
    await prepareWalmartPage(page, country, mobile);
    await page.goto(home, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);
    await humanDelay(3_000, 5_500);

    // More human-like behavior (smaller on mobile)
    const moveRange = mobile ? 150 : 400;
    await page.mouse.move(200 + Math.random() * moveRange, 150 + Math.random() * moveRange).catch(() => {});
    await humanDelay(500, 1200);
    await page.mouse.wheel(0, 200 + Math.floor(Math.random() * 300)).catch(() => {});
    await humanDelay(800, 1500);
    await page.mouse.move(300 + Math.random() * moveRange, 250 + Math.random() * moveRange).catch(() => {});
    await humanDelay(600, 1100);
}

/** Homepage + category browse — establishes cookies before first PDP fetch in a run. */
export async function warmWalmartSession(page: Page, country: 'US' | 'CA' = 'US'): Promise<void> {
    await warmWalmartHomepage(page, country, false);

    const categoryUrl =
        country === 'CA'
            ? 'https://www.walmart.ca/browse/electronics/10003'
            : 'https://www.walmart.com/browse/electronics/3944';

    await page.goto(categoryUrl, { waitUntil: 'domcontentloaded', timeout: 55_000 }).catch(() => undefined);
    await humanDelay(2_000, 3_500);
    await page.mouse.wheel(0, 350 + Math.random() * 250).catch(() => {});
    await humanDelay(900, 1_600);
    await page.mouse.move(280 + Math.random() * 320, 200 + Math.random() * 280).catch(() => {});
    await humanDelay(700, 1_200);
}

/**
 * Fetch product HTML via in-page fetch() from walmart origin (cookies + session included).
 * This bypasses many direct CDP goto blocks.
 */
export async function fetchWalmartProductHtml(page: Page, productUrl: string, country: 'US' | 'CA' = 'US'): Promise<string | null> {
    const url = walmartProductUrl(productUrl);

    await warmWalmartHomepage(page, country);

    try {
        // Use string function to avoid tsx/esbuild __name injection into evaluate
        const html = await page.evaluate(`
            async (fetchUrl) => {
                try {
                    const res = await fetch(fetchUrl, {
                        credentials: 'include',
                        headers: {
                            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                            'Accept-Language': 'en-US,en;q=0.9'
                        }
                    });
                    return res.ok ? await res.text() : null;
                } catch (e) { return null; }
            }
        `, url).catch(() => null);

        return html as string | null;
    } catch {
        return null;
    }
}

/** Browse a category then go to product (mimics natural path). */
export async function navigateWalmartViaCategory(page: Page, productUrl: string, country: 'US' | 'CA' = 'US'): Promise<void> {
    await warmWalmartHomepage(page, country);

    // Vary the warm-up category to look more natural
    const warmCategories = country === 'CA'
        ? ['https://www.walmart.ca/browse/grocery/10019', 'https://www.walmart.ca/browse/electronics/10003', 'https://www.walmart.ca/']
        : ['https://www.walmart.com/browse/grocery/976759', 'https://www.walmart.com/browse/electronics/3944', 'https://www.walmart.com/'];

    const categoryUrl = warmCategories[Math.floor(Math.random() * warmCategories.length)];

    await page.goto(categoryUrl, { waitUntil: 'domcontentloaded', timeout: 50_000 }).catch(() => undefined);
    await humanDelay(1500, 3000);
    await page.mouse.wheel(0, 350 + Math.random() * 300).catch(() => {});
    await humanDelay(700, 1400);
    // Occasional small scroll or move
    if (Math.random() > 0.5) {
        await page.mouse.move(200 + Math.random() * 500, 150 + Math.random() * 400).catch(() => {});
    }

    const url = walmartProductUrl(productUrl);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);
    await waitForWalmartProductShell(page);
}

export async function navigateWalmartProduct(page: Page, productUrl: string, country: 'US' | 'CA' = 'US'): Promise<void> {
    await prepareWalmartPage(page, country, false);

    const url = walmartProductUrl(productUrl);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);
    await waitForWalmartProductShell(page);
}

/** New strategy: warm via search results page then product (often less blocked). */
export async function navigateWalmartViaSearch(page: Page, productUrl: string, country: 'US' | 'CA' = 'US'): Promise<void> {
    await warmWalmartHomepage(page, country);

    const searchUrl = country === 'CA'
        ? 'https://www.walmart.ca/search?q=toothpaste'
        : 'https://www.walmart.com/search?q=cereal';

    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 50_000 }).catch(() => undefined);
    await humanDelay(1200, 2200);
    await page.mouse.wheel(0, 200 + Math.random() * 300).catch(() => {});
    await humanDelay(600, 1100);

    const url = walmartProductUrl(productUrl);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 55_000 }).catch(() => undefined);
    await waitForWalmartProductShell(page);
}

/** Mobile direct navigation strategy — often has lighter protections. */
export async function navigateWalmartMobile(page: Page, productUrl: string, country: 'US' | 'CA' = 'US'): Promise<void> {
    await prepareWalmartPage(page, country, true); // mobile=true

    const url = walmartProductUrl(productUrl);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);

    // Extra mobile-friendly waits and scrolls
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
    await humanDelay(1000, 2000);
    await page.mouse.wheel(0, 300).catch(() => {});
    await humanDelay(800, 1500);

    await waitForWalmartProductShell(page);
}

/**
 * Quick idea 3: Google referer direct.
 * Set a Google search referer before hitting the PDP. This sometimes helps with bot detection.
 */
export async function navigateWalmartWithGoogleReferer(page: Page, productUrl: string, country: 'US' | 'CA' = 'US'): Promise<void> {
    await prepareWalmartPage(page, country);

    // Set referer header to look like coming from Google
    await page.setExtraHTTPHeaders({
        Referer: 'https://www.google.com/search?q=walmart+product',
    }).catch(() => {});

    const url = walmartProductUrl(productUrl);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);
    await waitForWalmartProductShell(page);
}

/**
 * Quick idea 4: Extra human actions direct.
 * Direct navigation but with significantly more human-like behavior (multiple scrolls, pauses, mouse moves)
 * before and after load. Helps on stricter PerimeterX instances.
 */
export async function navigateWalmartExtraHuman(page: Page, productUrl: string, country: 'US' | 'CA' = 'US'): Promise<void> {
    await prepareWalmartPage(page, country);

    const url = walmartProductUrl(productUrl);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);

    // Extra human simulation
    await humanDelay(1200, 1800);
    await page.mouse.move(150 + Math.random()*500, 200 + Math.random()*300).catch(() => {});
    await page.mouse.wheel(0, 180 + Math.random()*220).catch(() => {});
    await humanDelay(900, 1400);
    await page.mouse.wheel(0, -80 + Math.random()*160).catch(() => {});
    await humanDelay(700, 1100);
    await page.evaluate(() => window.scrollBy(0, 400)).catch(() => {});
    await humanDelay(600, 900);

    await waitForWalmartProductShell(page);
}

/**
 * Quick idea 1: Search referer strategy.
 * Go to search results page first (sets good referer + cookies), then direct to PDP.
 * This mimics a user who searched then clicked a result.
 */
export async function navigateWalmartViaSearchReferer(page: Page, productUrl: string, country: 'US' | 'CA' = 'US'): Promise<void> {
    await warmWalmartHomepage(page, country);

    // Use a generic popular search to set referer/cookies
    const searchUrl = country === 'CA'
        ? 'https://www.walmart.ca/search?q=keyboard+mouse'
        : 'https://www.walmart.com/search?q=wireless+keyboard+mouse';

    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 50_000 }).catch(() => undefined);
    await humanDelay(1500, 2500);
    await page.mouse.wheel(0, 250 + Math.random() * 200).catch(() => {});
    await humanDelay(700, 1200);

    // Now go to product — the referer will be the search page
    const url = walmartProductUrl(productUrl);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);
    await waitForWalmartProductShell(page);
}

/**
 * Quick idea 2: Popular warm-up then direct.
 * Warm on a very high-traffic non-product page (deals or browse) before hitting the PDP.
 * These pages are usually less aggressively blocked.
 */
export async function navigateWalmartViaPopularWarm(page: Page, productUrl: string, country: 'US' | 'CA' = 'US'): Promise<void> {
    await warmWalmartHomepage(page, country);

    const popularUrls = country === 'CA'
        ? [
            'https://www.walmart.ca/deals',
            'https://www.walmart.ca/browse',
            'https://www.walmart.ca/search?q=',
          ]
        : [
            'https://www.walmart.com/deals',
            'https://www.walmart.com/browse',
            'https://www.walmart.com/search?q=',
          ];

    const warmUrl = popularUrls[Math.floor(Math.random() * popularUrls.length)];
    await page.goto(warmUrl, { waitUntil: 'domcontentloaded', timeout: 50_000 }).catch(() => undefined);
    await humanDelay(1800, 2800);
    await page.mouse.wheel(0, 300 + Math.random() * 250).catch(() => {});
    await humanDelay(900, 1400);

    const url = walmartProductUrl(productUrl);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);
    await waitForWalmartProductShell(page);
}

async function waitForWalmartProductShell(page: Page): Promise<void> {
    await page.waitForLoadState('networkidle', { timeout: 25_000 }).catch(() => undefined);
    await page
        .waitForSelector('script#__NEXT_DATA__, h1[itemprop="name"], [data-automation="product-title"], h1, [data-automation-id="product-title"]', {
            timeout: 30_000,
        })
        .catch(() => undefined);

    await page.mouse.wheel(0, 400).catch(() => {});
    await page.locator('h1, [data-automation="product-title"], [data-automation-id="product-title"]').first().scrollIntoViewIfNeeded().catch(() => {});
    await humanDelay(1_500, 2_500);
}

/** Optional ZenRows fallback (if ZENROWS_API_KEY set in env). */
export async function fetchWalmartViaZenRows(productUrl: string, country: 'US' | 'CA' = 'US'): Promise<string | null> {
    const apiKey = process.env.ZENROWS_API_KEY?.trim();
    if (!apiKey) return null;

    const url = walmartProductUrl(productUrl);
    const zenrowsUrl = new URL('https://api.zenrows.com/v1/');
    zenrowsUrl.searchParams.set('apikey', apiKey);
    zenrowsUrl.searchParams.set('url', url);
    zenrowsUrl.searchParams.set('js_render', 'true');
    zenrowsUrl.searchParams.set('premium_proxy', 'true');
    zenrowsUrl.searchParams.set('proxy_country', country.toLowerCase());

    try {
        const response = await fetch(zenrowsUrl.toString(), { signal: AbortSignal.timeout(90_000) });
        if (!response.ok) return null;
        return await response.text();
    } catch {
        return null;
    }
}

function extractTitleFromHtml(html: string): string {
    const match = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    return match?.[1]?.trim() ?? '';
}

function resultFromHtml(html: string, productPageUrl: string, strategy: WalmartLoadStrategy) {
    return {
        html,
        pageTitle: extractTitleFromHtml(html),
        pageUrl: productPageUrl,
        strategy,
    };
}

/**
 * Smart loader for Walmart product pages.
 * Tries multiple bypass strategies in order.
 */
export async function loadWalmartProduct(
    page: Page,
    productUrl: string,
    country: 'US' | 'CA' = 'US',
): Promise<{ html: string; pageUrl: string; pageTitle: string; strategy: WalmartLoadStrategy }> {
    const productPageUrl = walmartProductUrl(productUrl);

    // 1. ZenRows (if configured) — fast external proxy if available
    const zenrowsHtml = await fetchWalmartViaZenRows(productUrl, country);
    if (zenrowsHtml && !isWalmartBlocked(zenrowsHtml, extractTitleFromHtml(zenrowsHtml), productPageUrl)) {
        console.log(`[walmart] strategy=zenrows ok ${productPageUrl}`);
        return resultFromHtml(zenrowsHtml, productPageUrl, 'zenrows');
    }

    // 2. Category navigation — empirically the most reliable so far
    await navigateWalmartViaCategory(page, productUrl, country);
    let html = await page.content();
    let pageTitle = await page.title();
    let pageUrl = page.url();

    if (!isWalmartBlocked(html, pageTitle, pageUrl)) {
        console.log(`[walmart] strategy=category_navigation ok ${productPageUrl}`);
        return { html, pageTitle, pageUrl, strategy: 'category_navigation' };
    }
    console.log(`[walmart] strategy=category_navigation blocked ${productPageUrl}`);

    // 3. Search navigation — good balance of success rate
    await navigateWalmartViaSearch(page, productUrl, country);
    html = await page.content();
    pageTitle = await page.title();
    pageUrl = page.url();

    if (!isWalmartBlocked(html, pageTitle, pageUrl)) {
        console.log(`[walmart] strategy=search_navigation ok ${productPageUrl}`);
        return { html, pageTitle, pageUrl, strategy: 'search_navigation' };
    }
    console.log(`[walmart] strategy=search_navigation blocked ${productPageUrl}`);

    // 4. In-page fetch (lightweight, try after warm-up strategies)
    const fetched = await fetchWalmartProductHtml(page, productUrl, country);
    if (fetched && !isWalmartBlocked(fetched, extractTitleFromHtml(fetched), productPageUrl)) {
        console.log(`[walmart] strategy=in_page_fetch ok ${productPageUrl}`);
        return resultFromHtml(fetched, productPageUrl, 'in_page_fetch');
    }
    if (fetched) {
        console.log(`[walmart] strategy=in_page_fetch blocked ${productPageUrl}`);
    } else {
        console.log(`[walmart] strategy=in_page_fetch failed (null/non-200) ${productPageUrl}`);
    }

    // 5. Mobile direct (lighter protections)
    await navigateWalmartMobile(page, productUrl, country);
    html = await page.content();
    pageTitle = await page.title();
    pageUrl = page.url();

    if (!isWalmartBlocked(html, pageTitle, pageUrl)) {
        console.log(`[walmart] strategy=mobile_direct ok ${productPageUrl}`);
        return { html, pageTitle, pageUrl, strategy: 'mobile_direct' };
    }
    console.log(`[walmart] strategy=mobile_direct blocked ${productPageUrl}`);

    // 6. Search referer (mimics natural search click)
    await navigateWalmartViaSearchReferer(page, productUrl, country);
    html = await page.content();
    pageTitle = await page.title();
    pageUrl = page.url();

    if (!isWalmartBlocked(html, pageTitle, pageUrl)) {
        console.log(`[walmart] strategy=search_referer ok ${productPageUrl}`);
        return { html, pageTitle, pageUrl, strategy: 'search_referer' };
    }
    console.log(`[walmart] strategy=search_referer blocked ${productPageUrl}`);

    // 7. Popular warm-up then direct
    await navigateWalmartViaPopularWarm(page, productUrl, country);
    html = await page.content();
    pageTitle = await page.title();
    pageUrl = page.url();

    if (!isWalmartBlocked(html, pageTitle, pageUrl)) {
        console.log(`[walmart] strategy=popular_warm_direct ok ${productPageUrl}`);
        return { html, pageTitle, pageUrl, strategy: 'popular_warm_direct' };
    }
    console.log(`[walmart] strategy=popular_warm_direct blocked ${productPageUrl}`);

    // 8. Google referer direct
    await navigateWalmartWithGoogleReferer(page, productUrl, country);
    html = await page.content();
    pageTitle = await page.title();
    pageUrl = page.url();

    if (!isWalmartBlocked(html, pageTitle, pageUrl)) {
        console.log(`[walmart] strategy=google_referer_direct ok ${productPageUrl}`);
        return { html, pageTitle, pageUrl, strategy: 'google_referer_direct' };
    }
    console.log(`[walmart] strategy=google_referer_direct blocked ${productPageUrl}`);

    // 9. Extra human direct
    await navigateWalmartExtraHuman(page, productUrl, country);
    html = await page.content();
    pageTitle = await page.title();
    pageUrl = page.url();

    if (!isWalmartBlocked(html, pageTitle, pageUrl)) {
        console.log(`[walmart] strategy=extra_human_direct ok ${productPageUrl}`);
        return { html, pageTitle, pageUrl, strategy: 'extra_human_direct' };
    }
    console.log(`[walmart] strategy=extra_human_direct blocked ${productPageUrl}`);

    // 10. Direct navigation (last resort)
    await navigateWalmartProduct(page, productUrl, country);
    html = await page.content();
    pageTitle = await page.title();
    pageUrl = page.url();

    const finalBlocked = isWalmartBlocked(html, pageTitle, pageUrl);
    console.log(`[walmart] strategy=direct_navigation ${finalBlocked ? 'blocked' : 'ok'} ${productPageUrl}`);
    return { html, pageTitle, pageUrl, strategy: 'direct_navigation' };
}

/** Simple useful content check for Walmart pages (looks for __NEXT_DATA__ or product shell). */
export function pageHasWalmartContent(html: string): boolean {
    return (
        html.includes('__NEXT_DATA__') ||
        html.includes('__APP_DATA__') ||
        /data-automation-id=["']product-title["']/.test(html) ||
        /<h1[^>]*itemprop=["']name["']/.test(html) ||
        html.includes('usItemId') ||
        html.includes('priceInfo') ||
        /walmartimages\.com/.test(html)
    );
}

/**
 * Attempt to interact with common Walmart "robot or human" / HUMAN Security challenges.
 * Tries checkbox click or hold-button simulation. More aggressive now.
 */
export async function tryBypassWalmartChallenge(page: Page): Promise<boolean> {
    const title = (await page.title()).toLowerCase();
    let html = await page.content().catch(() => '');

    const isChallenge = title.includes('robot or human') ||
        html.toLowerCase().includes('activate and hold') ||
        html.toLowerCase().includes('verify you are human') ||
        html.toLowerCase().includes('check the box to confirm');

    if (!isChallenge) return false;

    console.log('[walmart] detected challenge page, attempting bypass interaction...');

    try {
        // Wait a bit for the challenge UI to fully render
        await humanDelay(800, 1500);

        // 1. Checkbox style
        const checkboxSelectors = [
            'input[type="checkbox"]',
            '.px-checkbox',
            '[role="checkbox"]',
            '#challenge-form input',
            'button[aria-label*="checkbox"]',
            '.challenge-checkbox',
        ];
        for (const sel of checkboxSelectors) {
            const el = page.locator(sel).first();
            if (await el.count() > 0 && await el.isVisible().catch(() => false)) {
                await el.click({ timeout: 4000 }).catch(() => {});
                await humanDelay(1200, 2200);
                await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
                html = await page.content().catch(() => html);
                if (!isWalmartBlocked(html, await page.title().catch(() => ''), page.url())) return true;
            }
        }

        // 2. Hold the button / "Activate and hold"
        const holdSelectors = [
            'button:has-text("hold")',
            '.px-captcha-button',
            '[id*="hold"]',
            'button[aria-label*="human"]',
            '.hold-button',
            '[data-testid*="challenge"] button',
            'div[role="button"]',
            'button.px-btn',
        ];
        for (const sel of holdSelectors) {
            const btn = page.locator(sel).first();
            if (await btn.count() > 0 && await btn.isVisible().catch(() => false)) {
                const box = await btn.boundingBox().catch(() => null);
                if (box) {
                    await page.mouse.move(box.x + box.width / 2 + (Math.random() - 0.5) * 10, box.y + box.height / 2 + (Math.random() - 0.5) * 10);
                    await humanDelay(200, 500);
                    await page.mouse.down();
                    await humanDelay(2800, 5200); // realistic hold time
                    await page.mouse.up();
                    await humanDelay(800, 1600);
                    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
                    html = await page.content().catch(() => html);
                    if (!isWalmartBlocked(html, await page.title().catch(() => ''), page.url())) return true;
                }
            }
        }

        // 3. Try JS click on common challenge elements
        try {
            await page.evaluate(() => {
                const btn = document.querySelector('button.px-btn, .px-captcha-button, [aria-label*="human"], button[title*="human"]');
                if (btn) (btn as HTMLElement).click();
                const chk = document.querySelector('input[type=checkbox], .checkbox');
                if (chk) (chk as HTMLElement).click();
            }).catch(() => {});
            await humanDelay(1500, 2500);
        } catch {}

        // 3. Any obvious "I'm not a robot" or continue buttons
        const continueBtn = page.locator('button, [role="button"], .btn').filter({ hasText: /continue|verify|confirm|not a robot|submit/i }).first();
        if (await continueBtn.count() > 0) {
            await continueBtn.click({ timeout: 5000 }).catch(() => {});
            await humanDelay(1500, 2500);
        }

        // Final wait and re-check
        await page.waitForTimeout(1500);
        html = await page.content().catch(() => html);
        return !isWalmartBlocked(html, await page.title().catch(() => ''), page.url());
    } catch (e) {
        console.log('[walmart] challenge bypass error (non-fatal):', (e as any)?.message || e);
    }

    return false;
}

/** Check if we have the critical product JSON even if the page shows a challenge overlay. */
export function hasWalmartProductJson(html: string): boolean {
    return html.includes('__NEXT_DATA__') && (html.includes('usItemId') || html.includes('"product"') || html.includes('priceInfo'));
}

/** Search/category listing pages — itemStacks, browse grids, product cards. */
export function hasWalmartListingJson(html: string): boolean {
    if (!html.includes('__NEXT_DATA__')) return false;
    return (
        html.includes('searchResult') ||
        html.includes('itemStacks') ||
        html.includes('contentLayout') ||
        html.includes('usItemId') ||
        /data-automation-id=["']product-(title|card|tile)["']/.test(html) ||
        /data-item-id=["']\d{5,}/.test(html)
    );
}

/** True when HTML likely contains at least one parseable listing product (not just challenge shell). */
export function hasListingProductsInHtml(html: string): boolean {
    if (/robot or human|verify you are human|activate and hold/i.test(html)) return false;
    if (/data-item-id=["']\d{5,14}["']/.test(html)) return true;
    return /"usItemId"\s*:\s*"\d{5,14}"[\s\S]{0,1200}?"name"\s*:\s*"/.test(html);
}
