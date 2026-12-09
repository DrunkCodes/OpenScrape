import { getNth } from '../utils/array.js';
import type { LinkSource } from '../types.js';

function parseLinkRows(rows: unknown, linkPath: number[], sourcePath: number[]): LinkSource[] {
    if (!Array.isArray(rows)) return [];
    const out: LinkSource[] = [];
    for (const row of rows) {
        const link = getNth<string>(row, ...linkPath) ?? null;
        const source = getNth<string>(row, ...sourcePath) ?? null;
        if (link || source) out.push({ link, source });
    }
    return out;
}

export function parseLinkSources(business: unknown[]): {
    reservations: LinkSource[];
    orderOnline: LinkSource[];
    menu: LinkSource | null;
} {
    const reservations = parseLinkRows(getNth(business, 46), [0], [1]);
    const orderOnlinePrimary = parseLinkRows(getNth(business, 75, 0, 1, 2), [1, 2, 0], [0, 0]);
    const orderOnlineFallback = parseLinkRows(getNth(business, 75, 0, 0, 2), [1, 2, 0], [0, 0]);
    const orderOnline = orderOnlinePrimary.length ? orderOnlinePrimary : orderOnlineFallback;

    const menuLink = getNth<string>(business, 38, 0) ?? null;
    const menuSource = getNth<string>(business, 38, 1) ?? null;
    const menu = menuLink || menuSource ? { link: menuLink, source: menuSource } : null;

    return { reservations, orderOnline, menu };
}