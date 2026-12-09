import { getNth } from '../utils/array.js';

export function parseOpenHours(business: unknown[]): Record<string, string[]> {
    const items = getNth<unknown[]>(business, 203, 0) ?? getNth<unknown[]>(business, 34, 1) ?? [];
    const hours: Record<string, string[]> = {};

    for (const item of items) {
        if (!Array.isArray(item)) continue;
        const day = getNth<string>(item, 0);
        if (!day) continue;

        const timeSlots = getNth<unknown[]>(item, 3);
        if (Array.isArray(timeSlots) && timeSlots.length > 0) {
            const times: string[] = [];
            for (const slot of timeSlots) {
                const timeStr = getNth<string>(slot, 0);
                if (timeStr) times.push(timeStr);
            }
            if (times.length) hours[day] = times;
            continue;
        }

        const legacyTimes = getNth<unknown[]>(item, 1) ?? [];
        const times = legacyTimes.map((value) => String(value)).filter(Boolean);
        if (times.length) hours[day] = times;
    }

    return hours;
}