import {
  readInput,
  log,
  sendProgress,
  sendData,
  sendComplete,
  sendError,
} from '../../shared/protocol.js';
import { RealtorClient } from './utils/client.js';
import { buildRotatingProxyUrls, type ProxyEnvConfig } from './utils/proxy.js';
import { normalizeInput } from './normalizeInput.js';
import type { ActorInput, RunContext } from './types.js';
import { runPropertySearch } from './features/search.js';
import { runPropertyDetails } from './features/propertyDetails.js';
import { runAgentSearch, runAgentDetails } from './features/agents.js';
import { runMarketData } from './features/marketData.js';

async function main(): Promise<void> {
  let input: Awaited<ReturnType<typeof readInput>>;
  try {
    input = await readInput();
  } catch (err) {
    sendError(`Failed to read input: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
    return;
  }

  log.info(`Campaign ${input.campaignId} — Realtor scraping type: ${input.scrapingType}`);

  // Build proxy configuration
  let proxyConfig: ProxyEnvConfig | null = null;
  const useProxy = input.config?.useProxy !== false;
  if (input.proxy && useProxy) {
    proxyConfig = {
      host: input.proxy.host,
      port: input.proxy.port,
      username: input.proxy.username,
      password: input.proxy.password,
      country: input.proxy.country || 'us',
      poolSize: input.proxy.poolSize || 8,
    };
    log.info(`Proxy configured (country: ${proxyConfig.country})`);
  } else if (!useProxy) {
    log.info('Proxy disabled by user — running without proxy');
  } else {
    log.warn('No proxy configured — running without proxy');
  }

  // Create the Realtor client (curl-impersonate on Linux when available)
  const client = new RealtorClient({
    proxyConfig,
    poolSize: proxyConfig?.poolSize ?? 4,
    log: {
      info: (message: string) => log.info(message),
      warning: (message: string) => log.warn(message),
      error: (message: string) => log.error(message),
    },
  });
  await client.init();

  // Track items scraped
  let totalItems = 0;

  const ctx: RunContext = {
    pushData: async (record: Record<string, unknown>) => {
      totalItems += 1;
      sendData([record]);
      sendProgress(totalItems, undefined, `Scraped ${totalItems} items`);
    },
    log: {
      info: (message: string) => log.info(message),
      warning: (message: string) => log.warn(message),
      error: (message: string) => log.error(message),
    },
  };

  try {
    // Normalize the config
    const actorInput = buildActorInput(input.scrapingType, input.config);
    const normalizedInput = normalizeInput(actorInput);

    log.info(`Starting Realtor ${input.scrapingType} scraper...`);

    const type = mapScrapingType(input.scrapingType);
    switch (type) {
      case 'property-search':
        await runPropertySearch(normalizedInput.propertySearch, client, ctx, normalizedInput.maxItems);
        break;
      case 'property-details':
        await runPropertyDetails(normalizedInput.propertyDetails, client, ctx);
        break;
      case 'agent-search':
        await runAgentSearch(normalizedInput.agentSearch, client, ctx, normalizedInput.maxItems);
        break;
      case 'agent-details':
        await runAgentDetails(normalizedInput.agentDetails, client, ctx);
        break;
      case 'market-data':
        await runMarketData(normalizedInput.marketData, client, ctx);
        break;
      default:
        sendError(`Unknown scraping type: ${input.scrapingType}`);
        process.exit(1);
        return;
    }

    log.info(`Scraping complete. Total items: ${totalItems}`);
    await client.dispose().catch(() => {});
    sendComplete(totalItems);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error(`Scraping failed: ${message}`);
    await client.dispose().catch(() => {});
    sendError(message);
    process.exit(1);
  }
}

function mapScrapingType(scrapingType: string): string {
  switch (scrapingType) {
    case 'search':
    case 'listing-watch':
    case 'property-search':
      return 'property-search';
    case 'property-details':
      return 'property-details';
    case 'agents':
    case 'agent-leads':
    case 'agent-search':
      return 'agent-search';
    case 'agent-details':
      return 'agent-details';
    case 'market-data':
      return 'market-data';
    default:
      return scrapingType;
  }
}

function asStatus(config: Record<string, unknown>): any[] {
  const s = config.status;
  if (Array.isArray(s)) return s;
  if (typeof s === 'string' && s.trim()) return [s.trim()];
  return [];
}

function buildActorInput(scrapingType: string, config: Record<string, unknown>): ActorInput {
  const base: ActorInput = {
    maxItems: (config.maxItems as number) || (config.maxResults as number) || 100,
  };
  const type = mapScrapingType(scrapingType);

  switch (type) {
    case 'property-search':
      return {
        ...base,
        enablePropertySearch: true,
        propertySearch: {
          location: (config.location as string) || '',
          zipCode: (config.zipCode as string) || '',
          propertyType: (config.propertyType as any[]) || [],
          minPrice: config.minPrice as number,
          maxPrice: config.maxPrice as number,
          minBeds: config.minBeds as number,
          maxBeds: config.maxBeds as number,
          minBaths: config.minBaths as number,
          maxBaths: config.maxBaths as number,
          minSqft: config.minSqft as number,
          maxSqft: config.maxSqft as number,
          daysOnMarket: config.daysOnMarket as number,
          status: asStatus(config),
          sortBy: (config.sortBy as any) || 'relevant',
        },
      };

    case 'property-details':
      return {
        ...base,
        enablePropertyDetails: true,
        propertyDetails: {
          url: (config.url as string) || (Array.isArray(config.urls) ? String(config.urls[0] || '') : ''),
          propertyId: (config.propertyId as string) || '',
        },
      };

    case 'agent-search':
      return {
        ...base,
        enableAgentSearch: true,
        agentSearch: {
          location: (config.location as string) || '',
          zipCode: (config.zipCode as string) || '',
          name: (config.name as string) || '',
          sortBy: (config.sortBy as any) || 'relevant',
        },
      };

    case 'agent-details':
      return {
        ...base,
        enableAgentDetails: true,
        agentDetails: {
          url: (config.url as string) || '',
          agentId: (config.agentId as string) || '',
        },
      };

    case 'market-data':
      return {
        ...base,
        enableMarketData: true,
        marketData: {
          location: (config.location as string) || '',
          zipCode: (config.zipCode as string) || '',
        },
      };

    default:
      return base;
  }
}

main().catch((err) => {
  sendError(`Fatal error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

process.on('SIGTERM', () => {
  log.info('Received SIGTERM, shutting down gracefully...');
  process.exit(0);
});

process.on('SIGINT', () => {
  log.info('Received SIGINT, shutting down gracefully...');
  process.exit(0);
});