import type { MercariCountryCode } from '../types.js';

export interface CountryConfig {
    code: MercariCountryCode;
    label: string;
    currency: string;
    baseUrl: string;
    apiUrl: string;
    /** Default language header */
    language: string;
}

export const COUNTRIES: Record<MercariCountryCode, CountryConfig> = {
    US: {
        code: 'US',
        label: 'United States',
        currency: 'USD',
        baseUrl: 'https://www.mercari.com',
        apiUrl: 'https://api.mercari.jp',
        language: 'en-US',
    },
    JP: {
        code: 'JP',
        label: 'Japan',
        currency: 'JPY',
        baseUrl: 'https://jp.mercari.com',
        apiUrl: 'https://api.mercari.jp',
        language: 'ja-JP',
    },
};

export function getCountryConfig(country: string | undefined): CountryConfig {
    const key = (country ?? 'US').toUpperCase() as MercariCountryCode;
    return COUNTRIES[key] ?? COUNTRIES.US;
}

export function isValidCountry(country: string): country is MercariCountryCode {
    return country.toUpperCase() in COUNTRIES;
}
