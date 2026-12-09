/**
 * HTML-only captcha detection (no browser).
 * Pure HTTP transport cannot inject captcha tokens into a live page, so this
 * is used only for logging / diagnostics.
 */

export type CaptchaType =
    | 'recaptcha_v2'
    | 'recaptcha_v3'
    | 'hcaptcha'
    | 'turnstile'
    | 'amazon_waf'
    | 'perimeterx'
    | 'akamai'
    | 'image'
    | 'unknown';

export interface DetectedCaptcha {
    type: CaptchaType;
    siteKey?: string;
    pageAction?: string;
    /** Whether 2Captcha supports solving this challenge type. */
    solvable: boolean;
    reason?: string;
}

export interface DetectCaptchaOptions {
    html?: string;
    pageTitle?: string;
}

/** Detect common bot challenges from raw HTML. */
export function detectCaptchaFromHtml(
    html: string,
    pageTitle = '',
): DetectedCaptcha | null {
    const lower = html.toLowerCase();
    const titleLower = pageTitle.toLowerCase();

    const recaptchaKey =
        html.match(/data-sitekey=["']([^"']+)["']/i)?.[1] ??
        html.match(/[?&]k=([A-Za-z0-9_-]{20,})/)?.[1];

    if (
        lower.includes('g-recaptcha') ||
        lower.includes('google.com/recaptcha') ||
        lower.includes('recaptcha/api')
    ) {
        const isV3 = lower.includes('recaptcha/api.js?render=') || lower.includes('grecaptcha.execute');
        return {
            type: isV3 ? 'recaptcha_v3' : 'recaptcha_v2',
            siteKey: recaptchaKey,
            solvable: Boolean(recaptchaKey),
            reason: isV3 ? 'reCAPTCHA v3 markers' : 'reCAPTCHA v2 markers',
        };
    }

    if (lower.includes('hcaptcha.com') || lower.includes('h-captcha')) {
        return {
            type: 'hcaptcha',
            siteKey: recaptchaKey,
            solvable: Boolean(recaptchaKey),
            reason: 'hCaptcha markers',
        };
    }

    if (lower.includes('challenges.cloudflare.com') || lower.includes('cf-turnstile') || lower.includes('cf-chl')) {
        return {
            type: 'turnstile',
            siteKey: recaptchaKey,
            solvable: Boolean(recaptchaKey),
            reason: 'Cloudflare Turnstile / challenge markers',
        };
    }

    if (
        lower.includes('splashui/challenge') ||
        lower.includes('pardon our interruption') ||
        titleLower.includes('pardon our interruption') ||
        lower.includes('challenge-container')
    ) {
        return {
            type: 'akamai',
            solvable: false,
            reason: 'Akamai / eBay splash challenge',
        };
    }

    if (lower.includes('px-captcha') || lower.includes('perimeterx')) {
        return {
            type: 'perimeterx',
            solvable: false,
            reason: 'PerimeterX markers',
        };
    }

    return null;
}
