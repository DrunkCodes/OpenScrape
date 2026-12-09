/**
 * Pay-per-event monetization.
 *
 * Event names must match keys configured in Apify Console → Actor → Monetization.
 * Synthetic names starting with `apify-` (e.g. `apify-default-dataset-item`) cannot be
 * charged manually via Actor.charge / pushData(eventName) — the SDK rejects them.
 * Use a custom event and charge it when you push each billable result.
 *
 * Console setup (required for revenue):
 * 1. Pricing model: Pay per event
 * 2. Add event name: `result` (this constant), title e.g. "Result", price per item
 * 3. Prefer removing `apify-default-dataset-item` if you only charge via this event
 *    (avoids double billing if platform auto-charge for dataset items is also active)
 */
export const PPE_RESULT_EVENT = 'result';
