/**
 * Pure TypeScript X-Bogus for TikTok web query strings.
 * Ported from Video Studio engine/trends/providers/tiktok/xbogus.py
 */

import { createHash } from 'node:crypto';

function md5Bytes(data: Buffer | string): Buffer {
    return createHash('md5').update(data).digest();
}

function rc4(key: Buffer, data: Buffer): Buffer {
    const s = Array.from({ length: 256 }, (_, i) => i);
    let j = 0;
    for (let i = 0; i < 256; i++) {
        j = (j + s[i] + key[i % key.length]) % 256;
        [s[i], s[j]] = [s[j], s[i]];
    }
    let i = 0;
    j = 0;
    const out = Buffer.alloc(data.length);
    for (let n = 0; n < data.length; n++) {
        i = (i + 1) % 256;
        j = (j + s[i]) % 256;
        [s[i], s[j]] = [s[j], s[i]];
        out[n] = data[n] ^ s[(s[i] + s[j]) % 256];
    }
    return out;
}

export function generateXBogus(
    query: string,
    userAgent: string,
    timestamp?: number,
): string {
    const ts = Math.floor(timestamp ?? Date.now() / 1000);

    let md5Query = md5Bytes(query);
    md5Query = md5Bytes(md5Query);

    const uaKey = Buffer.from([0x00, 0x01, 0x0c]);
    const uaRc4 = rc4(uaKey, Buffer.from(userAgent, 'utf-8'));
    const uaB64 = Buffer.from(uaRc4.toString('base64'), 'utf-8');
    let md5Ua = md5Bytes(uaB64);
    md5Ua = md5Bytes(md5Ua);

    const array: Array<number | number> = [
        64,
        0.00390625 as unknown as number, // placeholder float slot — packed specially
        1,
        8,
        md5Query[14],
        md5Query[15],
        md5Ua[14],
        md5Ua[15],
        (ts >> 24) & 255,
        (ts >> 16) & 255,
        (ts >> 8) & 255,
        ts & 255,
    ];

    // Match Python: array[1] is float 0.00390625 — pack first byte of big-endian float
    const rawParts: number[] = [];
    let checksum = 0;
    for (let idx = 0; idx < array.length; idx++) {
        if (idx === 1) {
            const fbuf = Buffer.alloc(4);
            fbuf.writeFloatBE(0.00390625, 0);
            rawParts.push(fbuf[0]);
            continue;
        }
        const v = array[idx] as number;
        checksum ^= v;
        rawParts.push(v & 255);
    }
    rawParts.push(checksum & 255);

    const raw = Buffer.from(rawParts);
    const key = Buffer.from([0xff & ((ts ^ 0xffffff) % 256), 0x1c, 0x0a]);
    const enc = rc4(key, raw);
    let bogus = enc
        .toString('base64')
        .replace(/\+/g, 'D')
        .replace(/\//g, 'G')
        .replace(/=/g, '');
    if (bogus.length < 28) {
        bogus = (bogus + 'DFSzKwVLHZiAN9bhCt3W4XpP1dmT').slice(0, 40);
    }
    return bogus.slice(0, 40);
}

export function signQueryParams(
    params: Record<string, string | number | boolean | null | undefined>,
    userAgent: string,
): Record<string, string> {
    const clean: Record<string, string> = {};
    for (const [key, value] of Object.entries(params)) {
        if (value === null || value === undefined || value === false) continue;
        if (value === true) clean[key] = 'true';
        else clean[key] = String(value);
    }
    const query = new URLSearchParams(clean).toString();
    clean['X-Bogus'] = generateXBogus(query, userAgent);
    return clean;
}
