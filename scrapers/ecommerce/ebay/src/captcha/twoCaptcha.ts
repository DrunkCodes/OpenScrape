/**
 * 2Captcha helpers — retained as no-ops for pure-HTTP transport.
 * Interactive captcha solving requires a browser; the HTTP client rotates proxies instead.
 */

export function isTwoCaptchaConfigured(apiKey?: string | null): boolean {
    return Boolean(apiKey?.trim() || process.env.TWOCAPTCHA_API_KEY?.trim() || process.env.CAPTCHA_API_KEY?.trim());
}

export async function solveCaptchaOnPage(): Promise<{ solved: boolean; type?: string }> {
    return { solved: false };
}
