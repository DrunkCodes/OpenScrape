import { chromium, type Browser, type LaunchOptions } from 'playwright';

let sharedBrowser: Browser | null = null;

export function getPlaywrightLaunchOptions(headless: boolean): LaunchOptions {
    const args = [
        '--disable-blink-features=AutomationControlled',
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
    ];

    const options: LaunchOptions = { headless, args };

    const chromePath = process.env.APIFY_CHROME_EXECUTABLE_PATH
        || process.env.CHROME_PATH;
    if (chromePath) {
        options.executablePath = chromePath;
    }

    return options;
}

export async function launchSharedBrowser(headless: boolean): Promise<Browser> {
    if (!sharedBrowser) {
        sharedBrowser = await chromium.launch(getPlaywrightLaunchOptions(headless));
    }
    return sharedBrowser;
}

export async function closeSharedBrowser(): Promise<void> {
    if (sharedBrowser) {
        await sharedBrowser.close();
        sharedBrowser = null;
    }
}