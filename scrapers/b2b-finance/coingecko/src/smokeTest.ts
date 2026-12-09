/** Quick live smoke check: top 3 coins, no enrichment. Run: npm run smoke */
import { CoinGeckoClient } from './utils/coingeckoClient.js';
import { mapMarketCoin } from './utils/mapping.js';

const client = new CoinGeckoClient({ getProxyUrl: async () => undefined, log: console.log });
await client.warmUp();
const t0 = Date.now();
const items = await client.getMarkets({ vsCurrency: 'usd', order: 'market_cap_desc', perPage: 3, page: 1 });
console.log(`markets: ${items.length} row(s) in ${Date.now() - t0}ms`);
for (const [i, item] of items.entries()) {
    const r = mapMarketCoin(item, i + 1, 'usd');
    console.log(`- ${r.market_cap_rank} ${r.name} (${r.symbol}) = ${r.current_price} ${r.vs_currency}`);
}
const trend = await client.getTrending();
console.log(`trending: ${trend.length} row(s)`);
if (!items.length) process.exit(1);
