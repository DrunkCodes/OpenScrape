/** Client version strings for session initialization. */
export const ANDROID_APP_VERSION_LIST: readonly string[] = [
    'Version 2024.47.0/Build 2029755',
    'Version 2024.46.0/Build 2012731',
    'Version 2024.45.0/Build 2001943',
    'Version 2024.44.0/Build 1988458',
    'Version 2024.43.0/Build 1972250',
    'Version 2024.42.0/Build 1952440',
    'Version 2024.41.0/Build 1941199',
    'Version 2024.40.0/Build 1928580',
    'Version 2024.39.0/Build 1916713',
    'Version 2024.38.0/Build 1902791',
    'Version 2024.37.0/Build 1888053',
    'Version 2024.36.0/Build 1875012',
    'Version 2024.35.0/Build 1861437',
    'Version 2024.34.0/Build 1837909',
    'Version 2024.33.0/Build 1819908',
    'Version 2024.32.0/Build 1809095',
    'Version 2024.31.0/Build 1786202',
    'Version 2024.30.0/Build 1770787',
    'Version 2024.28.0/Build 1737665',
    'Version 2024.26.0/Build 1710470',
    'Version 2024.25.0/Build 1693595',
    'Version 2024.24.1/Build 1682520',
    'Version 2024.23.1/Build 1665606',
    'Version 2024.22.1/Build 1652272',
    'Version 2024.20.0/Build 1612800',
    'Version 2024.18.0/Build 1577901',
    'Version 2024.16.0/Build 1551366',
    'Version 2024.14.0/Build 1520556',
    'Version 2024.12.0/Build 1494694',
    'Version 2024.10.0/Build 1470045',
];

export const REDDIT_ANDROID_OAUTH_CLIENT_ID = 'ohXpoqrZYub1kg';

export const REDDIT_GENERIC_WEB_CLIENT_ID = '3XfBJWliHvqACnXrfIYlLw';

export function pickRandom<T>(list: readonly T[]): T {
    return list[Math.floor(Math.random() * list.length)]!;
}

export function randomAndroidVersion(): string {
    return pickRandom(ANDROID_APP_VERSION_LIST);
}

export function randomAndroidOsVersion(): number {
    return 9 + Math.floor(Math.random() * 6);
}

export function randomDeviceId(length = 20): string {
    const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    return Array.from({ length }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

export function randomUuid(): string {
    return crypto.randomUUID();
}

export function randomQos(): string {
    const value = (1000 + Math.random() * 99000) / 1000;
    return value.toFixed(3);
}

export function randomMediaCodecs(): string {
    const extras = Math.random() > 0.5 ? ', video/x-vnd.on2.vp9' : '';
    return `available-codecs=video/avc, video/hevc${extras}`;
}
