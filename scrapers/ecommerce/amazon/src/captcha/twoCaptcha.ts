import type { Page } from 'playwright';
import { detectCaptchaOnPage, type DetectedCaptcha } from './detect.js';

const API_BASE = 'https://api.2captcha.com';
const DEFAULT_POLL_MS = 5_000;
const DEFAULT_TIMEOUT_MS = 120_000;

export interface TwoCaptchaSolveOptions {
    apiKey?: string;
    pageUrl?: string;
    minScore?: number;
    pollIntervalMs?: number;
    timeoutMs?: number;
    log?: (message: string) => void;
}

interface CreateTaskResponse {
    errorId: number;
    errorCode?: string;
    errorDescription?: string;
    taskId?: number;
}

interface GetTaskResultResponse {
    errorId: number;
    errorCode?: string;
    errorDescription?: string;
    status?: 'processing' | 'ready';
    solution?: {
        gRecaptchaResponse?: string;
        token?: string;
        captcha_voucher?: string;
        text?: string;
        userAgent?: string;
    };
}

export function getTwoCaptchaApiKey(override?: string | null): string | null {
    const key = override?.trim() || process.env.TWOCAPTCHA_API_KEY?.trim() || process.env.CAPTCHA_API_KEY?.trim();
    return key || null;
}

export function isTwoCaptchaConfigured(override?: string | null): boolean {
    return Boolean(getTwoCaptchaApiKey(override));
}

function logMessage(log: TwoCaptchaSolveOptions['log'], message: string): void {
    log?.(`[2captcha] ${message}`);
}

async function createTask(clientKey: string, task: Record<string, unknown>): Promise<number> {
    const response = await fetch(`${API_BASE}/createTask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientKey, task }),
        signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
        throw new Error(`createTask HTTP ${response.status}`);
    }

    const body = (await response.json()) as CreateTaskResponse;
    if (body.errorId !== 0 || !body.taskId) {
        throw new Error(body.errorDescription ?? body.errorCode ?? 'createTask failed');
    }

    return body.taskId;
}

async function pollTaskResult(
    clientKey: string,
    taskId: number,
    pollIntervalMs: number,
    timeoutMs: number,
    extractSolution: (body: GetTaskResultResponse) => string | undefined,
): Promise<string> {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));

        const response = await fetch(`${API_BASE}/getTaskResult`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clientKey, taskId }),
            signal: AbortSignal.timeout(30_000),
        });

        if (!response.ok) {
            throw new Error(`getTaskResult HTTP ${response.status}`);
        }

        const body = (await response.json()) as GetTaskResultResponse;
        if (body.errorId !== 0) {
            throw new Error(body.errorDescription ?? body.errorCode ?? 'getTaskResult failed');
        }

        if (body.status === 'ready') {
            const result = extractSolution(body);
            if (!result) throw new Error('2Captcha returned ready status without a solution');
            return result;
        }
    }

    throw new Error(`2Captcha task ${taskId} timed out after ${timeoutMs}ms`);
}

function buildTokenTask(detected: DetectedCaptcha, pageUrl: string, minScore: number): Record<string, unknown> | null {
    const websiteURL = pageUrl;
    const websiteKey = detected.siteKey;

    switch (detected.type) {
        case 'recaptcha_v2':
        case 'amazon_waf':
            if (!websiteKey) return null;
            return { type: 'RecaptchaV2TaskProxyless', websiteURL, websiteKey };
        case 'recaptcha_v3':
            if (!websiteKey) return null;
            return {
                type: 'RecaptchaV3TaskProxyless',
                websiteURL,
                websiteKey,
                minScore,
                pageAction: detected.pageAction ?? 'verify',
            };
        case 'hcaptcha':
            if (!websiteKey) return null;
            return { type: 'HCaptchaTaskProxyless', websiteURL, websiteKey };
        case 'turnstile':
            if (!websiteKey) return null;
            return { type: 'TurnstileTaskProxyless', websiteURL, websiteKey };
        default:
            return null;
    }
}

async function solveImageCaptcha(apiKey: string, imageBase64: string, options: TwoCaptchaSolveOptions): Promise<string> {
    logMessage(options.log, 'creating ImageToText task for Amazon image captcha');
    const taskId = await createTask(apiKey, {
        type: 'ImageToTextTask',
        body: imageBase64,
        phrase: false,
        case: true,
        numeric: 0,
        math: false,
        minLength: 1,
        maxLength: 8,
    });

    return pollTaskResult(
        apiKey,
        taskId,
        options.pollIntervalMs ?? DEFAULT_POLL_MS,
        options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        (body) => body.solution?.text,
    );
}

export async function solveCaptchaToken(
    detected: DetectedCaptcha,
    options: TwoCaptchaSolveOptions = {},
): Promise<string | null> {
    const apiKey = getTwoCaptchaApiKey(options.apiKey);
    if (!apiKey) return null;

    if (!detected.solvable) {
        logMessage(options.log, `skipped ${detected.type}: ${detected.reason ?? 'not solvable'}`);
        return null;
    }

    if (detected.type === 'image') {
        return null;
    }

    const pageUrl = options.pageUrl ?? '';
    const task = buildTokenTask(detected, pageUrl, options.minScore ?? 0.3);
    if (!task) {
        logMessage(options.log, `skipped ${detected.type}: missing sitekey or unsupported task`);
        return null;
    }

    logMessage(options.log, `creating ${detected.type} task for ${pageUrl}`);
    const taskId = await createTask(apiKey, task);
    logMessage(options.log, `task ${taskId} created — polling for result`);

    const token = await pollTaskResult(
        apiKey,
        taskId,
        options.pollIntervalMs ?? DEFAULT_POLL_MS,
        options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        (body) => body.solution?.gRecaptchaResponse ?? body.solution?.token ?? body.solution?.captcha_voucher,
    );

    logMessage(options.log, `task ${taskId} solved`);
    return token;
}

const AMAZON_CAPTCHA_IMAGE_SELECTORS = [
    '#captchacharacters img',
    '#auth-captcha-image',
    'form img[src*="captcha"]',
    'img[src*="opfcaptcha"]',
];

async function captureAmazonCaptchaImage(page: Page): Promise<string | null> {
    for (const selector of AMAZON_CAPTCHA_IMAGE_SELECTORS) {
        const locator = page.locator(selector).first();
        if ((await locator.count()) === 0) continue;
        try {
            if (!(await locator.isVisible({ timeout: 2_000 }))) continue;
            const buffer = await locator.screenshot({ type: 'png' });
            return buffer.toString('base64');
        } catch {
            continue;
        }
    }
    return null;
}

async function submitAmazonImageCaptcha(page: Page, text: string): Promise<void> {
    const inputSelectors = [
        'input[name="field-keywords"]',
        '#captchacharacters',
        'input#captchacharacters',
        '#auth-captcha-guess',
    ];

    for (const selector of inputSelectors) {
        const input = page.locator(selector).first();
        if ((await input.count()) === 0) continue;
        await input.fill(text);
        break;
    }

    const submitSelectors = [
        'button[type="submit"]',
        'input[type="submit"]',
        'span.a-button-inner button',
        'button.a-button-text',
        '.a-button-primary button',
    ];

    for (const selector of submitSelectors) {
        const button = page.locator(selector).first();
        if ((await button.count()) === 0) continue;
        await button.click({ timeout: 5_000 }).catch(() => undefined);
        break;
    }
}

/** Inject solved token and trigger common captcha callbacks. */
export async function injectCaptchaToken(page: Page, detected: DetectedCaptcha, token: string): Promise<void> {
    await page.evaluate(
        ({ captchaType, captchaToken }) => {
            const setTextarea = (selector: string) => {
                const el = document.querySelector<HTMLTextAreaElement>(selector);
                if (el) {
                    el.value = captchaToken;
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                }
            };

            switch (captchaType) {
                case 'recaptcha_v2':
                case 'recaptcha_v3':
                case 'amazon_waf':
                    setTextarea('#g-recaptcha-response');
                    setTextarea('textarea[name="g-recaptcha-response"]');
                    break;
                case 'hcaptcha':
                    setTextarea('[name="h-captcha-response"]');
                    setTextarea('textarea[name="h-captcha-response"]');
                    break;
                case 'turnstile':
                    setTextarea('[name="cf-turnstile-response"]');
                    setTextarea('input[name="cf-turnstile-response"]');
                    break;
                default:
                    break;
            }

            const win = window as Window & {
                ___grecaptcha_cfg?: {
                    clients?: Record<string, { callback?: (...args: unknown[]) => void }>;
                };
            };

            if (captchaType === 'recaptcha_v2' || captchaType === 'recaptcha_v3' || captchaType === 'amazon_waf') {
                const cfg = win.___grecaptcha_cfg?.clients;
                if (cfg) {
                    for (const client of Object.values(cfg)) {
                        client.callback?.(captchaToken);
                    }
                }
            }

            const submitBtn = document.querySelector<HTMLButtonElement>(
                'button[type="submit"], input[type="submit"], form button',
            );
            submitBtn?.click();
        },
        { captchaType: detected.type, captchaToken: token },
    );
}

/**
 * Detect captcha on page, solve via 2Captcha when configured, inject token or text, and wait for navigation.
 * Returns true when a solution was submitted (caller should re-fetch page content).
 */
export async function solveCaptchaOnPage(page: Page, options: TwoCaptchaSolveOptions = {}): Promise<boolean> {
    const apiKey = getTwoCaptchaApiKey(options.apiKey);
    if (!apiKey) {
        logMessage(options.log, 'skipped — no API key (set TWOCAPTCHA_API_KEY in Actor env or .env locally)');
        return false;
    }

    const pageUrl = options.pageUrl ?? page.url();
    const html = await page.content();
    const pageTitle = await page.title();
    const detected = await detectCaptchaOnPage(page, { html, pageTitle });

    if (!detected) {
        logMessage(options.log, 'skipped — no captcha detected on page');
        return false;
    }

    if (!detected.solvable) {
        logMessage(options.log, `skipped ${detected.type}: ${detected.reason ?? 'not solvable via 2Captcha'}`);
        return false;
    }

    if (detected.type === 'image') {
        const imageBase64 = await captureAmazonCaptchaImage(page);
        if (!imageBase64) {
            logMessage(options.log, 'skipped image captcha — could not capture captcha image');
            return false;
        }

        logMessage(options.log, 'solving Amazon image captcha via ImageToText');
        const text = await solveImageCaptcha(apiKey, imageBase64, options);
        logMessage(options.log, `image captcha solved: ${text.length} characters`);
        await submitAmazonImageCaptcha(page, text);
    } else {
        const token = await solveCaptchaToken(detected, { ...options, pageUrl, apiKey });
        if (!token) return false;
        await injectCaptchaToken(page, detected, token);
    }

    await Promise.race([
        page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => undefined),
        page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined),
        page.waitForTimeout(5_000),
    ]);

    return true;
}
