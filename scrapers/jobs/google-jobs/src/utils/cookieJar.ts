import { CookieJar } from 'tough-cookie';

export interface SimpleCookie {
    name: string;
    value: string;
    domain: string;
    path?: string;
    secure?: boolean;
}

export async function importCookiesToJar(cookies: SimpleCookie[], jar: CookieJar, fallbackOrigin = 'https://www.google.com'): Promise<void> {
    for (const cookie of cookies) {
        const domain = cookie.domain.startsWith('.') ? cookie.domain : `.${cookie.domain}`;
        const path = cookie.path || '/';
        const secure = cookie.secure ? '; Secure' : '';
        const cookieStr = `${cookie.name}=${cookie.value}; Domain=${domain}; Path=${path}${secure}`;
        const origin = cookie.domain.startsWith('.')
            ? `https://${cookie.domain.slice(1)}`
            : `https://${cookie.domain}`;
        try {
            await jar.setCookie(cookieStr, origin);
        } catch {
            try {
                await jar.setCookie(cookieStr, fallbackOrigin);
            } catch {
                // skip invalid cookie
            }
        }
    }
}

export function exportPlaywrightCookies(
    cookies: Array<{ name: string; value: string; domain: string; path: string; secure?: boolean }>,
): SimpleCookie[] {
    return cookies.map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
        secure: c.secure,
    }));
}