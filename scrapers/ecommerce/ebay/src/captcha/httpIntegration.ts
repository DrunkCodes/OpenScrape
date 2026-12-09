/**
 * Captcha integration stub for pure-HTTP transport.
 *
 * Browser-based 2Captcha injection is not available without Playwright.
 * The HTTP client retries with fresh proxy sessions instead.
 */

import { detectCaptchaFromHtml } from './detect.js';

export interface MaybeSolveCaptchaOptions {
    twoCaptchaApiKey?: string | null;
    log?: (message: string) => void;
    pageTitle?: string;
}

/**
 * Pure HTTP cannot complete interactive captcha flows. Detect and log only.
 */
export async function maybeSolveCaptchaAndReload(
    _unused: unknown,
    url: string,
    html: string,
    options: MaybeSolveCaptchaOptions = {},
): Promise<{ html: string; solved: boolean }> {
    const detected = detectCaptchaFromHtml(html, options.pageTitle ?? '');
    if (detected) {
        options.log?.(
            `[captcha] Detected ${detected.type} on ${url} (solvable=${detected.solvable}) — ` +
                'HTTP client will rotate proxy/session instead of browser solve',
        );
    }
    return { html, solved: false };
}
