import type { Page } from 'playwright';
import { isBotChallenge } from '../utils/html.js';
import { detectCaptchaOnPage, isCaptchaOrBotChallenge } from './detect.js';
import { isTwoCaptchaConfigured, solveCaptchaOnPage } from './twoCaptcha.js';

export interface CaptchaHandlerOptions {
    twoCaptchaApiKey?: string | null;
    log?: (message: string) => void;
}

/**
 * When Amazon returns a bot/captcha page and 2Captcha is configured, attempt to solve and reload content.
 */
export async function maybeSolveCaptchaAndReload(
    page: Page,
    url: string,
    html: string,
    options: CaptchaHandlerOptions = {},
): Promise<{ html: string; solved: boolean }> {
    const pageTitle = await page.title();
    const detected = await detectCaptchaOnPage(page, { html, pageTitle });

    const challengePresent =
        isBotChallenge(html) || isCaptchaOrBotChallenge(html, pageTitle, detected);

    if (!challengePresent) {
        return { html, solved: false };
    }

    if (!isTwoCaptchaConfigured(options.twoCaptchaApiKey)) {
        options.log?.('[2captcha] skipped — no API key (set TWOCAPTCHA_API_KEY in Actor env)');
        return { html, solved: false };
    }

    if (detected && !detected.solvable) {
        options.log?.(`[2captcha] skipped ${detected.type}: ${detected.reason ?? 'not solvable'}`);
        return { html, solved: false };
    }

    options.log?.(`[2captcha] bot/captcha detected — attempting solve (${detected?.type ?? 'auto-detect'})`);

    const solved = await solveCaptchaOnPage(page, {
        apiKey: options.twoCaptchaApiKey ?? undefined,
        pageUrl: page.url() || url,
        log: options.log,
    });

    if (!solved) {
        options.log?.('[2captcha] solve did not complete — falling back to proxy retry');
        return { html, solved: false };
    }

    options.log?.('[2captcha] captcha solved — reloading page content');

    await page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(async () => {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined);
    });
    await page.waitForTimeout(2_000);

    return { html: await page.content(), solved: true };
}
