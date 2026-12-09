declare module 'tough-cookie' {
    export class CookieJar {
        constructor(setCookieStr?: string, options?: unknown);
        setCookieSync(str: string, url: string, options?: unknown): unknown;
        getCookieStringSync(url: string, options?: unknown): string;
        getCookiesSync(url: string, options?: unknown): unknown[];
    }
}
