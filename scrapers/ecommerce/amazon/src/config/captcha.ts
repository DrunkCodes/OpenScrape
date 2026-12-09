/** Resolve 2Captcha API key from Actor environment variables or local .env (owner-only, not user input). */
export function resolveCaptchaApiKey(): string | null {
    return process.env.TWOCAPTCHA_API_KEY?.trim() || process.env.CAPTCHA_API_KEY?.trim() || null;
}

export function isCaptchaSolvingEnabled(): boolean {
    return Boolean(resolveCaptchaApiKey());
}
