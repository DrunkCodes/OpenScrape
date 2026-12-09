import { InputValidationError } from './safeLog.js';
export function proxyCountry(country = 'US'): string { return country.toUpperCase() === 'UK' ? 'GB' : country.toUpperCase(); }
export function readProxyEnv(country = 'US'): string {
    const host = process.env.DATAIMPULSE_HOST;
    const user = process.env.DATAIMPULSE_USER;
    const pass = process.env.DATAIMPULSE_PASS;
    if (!host || !user || !pass) throw new InputValidationError('Local connection settings are missing. Fill the private environment file using the example.');
    try {
        const url = new URL(`http://${host}:${process.env.DATAIMPULSE_PORT || '10000'}`);
        url.username = `${user.replace(/__cr\.[a-z]+/i, '')}__cr.${proxyCountry(country).toLowerCase()}`;
        url.password = pass;
        return url.href;
    } catch { throw new InputValidationError('Local connection settings are invalid.'); }
}
