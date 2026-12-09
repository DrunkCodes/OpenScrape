#!/usr/bin/env node
/**
 * OpenScrape MCP Server (stdio JSON-RPC 2.0)
 * Zero-dependency Model Context Protocol server exposing 110+ scrapers to AI agents.
 */
import { createInterface } from 'node:readline';
import {
  getScraper,
  getScraperSchema,
  listScrapers,
  loadCatalog,
  runScraper,
} from '../../cli/src/runner.mjs';

const SERVER_INFO = {
  name: 'openscrape',
  version: '1.0.0',
};

const TOOLS = [
  {
    name: 'list_scrapers',
    description:
      'Discover available OpenScrape web scrapers across 110+ platforms (directories, jobs, e-commerce, social, real estate, travel, B2B, healthcare/legal). Filter by category or search query.',
    inputSchema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          description:
            'Optional category ID: directories, jobs, ecommerce, social, real-estate, travel, home-services, b2b-finance, healthcare-legal',
        },
        query: {
          type: 'string',
          description: 'Optional search term (e.g. "google maps", "jobs", "real estate", "reviews")',
        },
      },
    },
  },
  {
    name: 'get_scraper_schema',
    description:
      'Get the exact JSON input schema, parameters, defaults, and metadata for a specific OpenScrape scraper before running it.',
    inputSchema: {
      type: 'object',
      required: ['slug'],
      properties: {
        slug: {
          type: 'string',
          description: 'Scraper slug from list_scrapers (e.g. "google-maps", "indeed", "amazon", "zillow")',
        },
      },
    },
  },
  {
    name: 'run_scraper',
    description:
      'Execute an OpenScrape scraper with the given input parameters and optional proxy URL, returning structured JSON results.',
    inputSchema: {
      type: 'object',
      required: ['slug', 'input'],
      properties: {
        slug: {
          type: 'string',
          description: 'Scraper slug (e.g. "google-maps", "yelp", "remoteok")',
        },
        input: {
          type: 'object',
          description: 'Scraper-specific input parameters matching get_scraper_schema',
        },
        proxy: {
          type: 'string',
          description:
            'Optional proxy URL (e.g. http://user:pass@host:port). Falls back to PROXY_URL / PROXY_HOST in .env.',
        },
        country: {
          type: 'string',
          description: 'Optional 2-letter proxy country code (e.g. "us", "gb")',
        },
        useProxy: {
          type: 'boolean',
          description: 'Set false to explicitly run without a proxy',
        },
        maxReturnItems: {
          type: 'number',
          description: 'Max records to return in the tool response (default: 50) to keep context compact',
        },
      },
    },
  },
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function replyError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handleToolCall(name, args = {}) {
  if (name === 'list_scrapers') {
    const catalog = loadCatalog();
    const items = listScrapers({ category: args.category, query: args.query });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              total: items.length,
              categories: catalog.categories,
              scrapers: items.map((s) => ({
                slug: s.slug,
                name: s.name,
                category: s.category,
                description: s.description,
                usesPlaywright: s.usesPlaywright,
              })),
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  if (name === 'get_scraper_schema') {
    const scraper = getScraper(args.slug);
    if (!scraper) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Unknown scraper "${args.slug}". Call list_scrapers first.` }],
      };
    }
    const schema = getScraperSchema(args.slug);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ scraper, schema }, null, 2),
        },
      ],
    };
  }

  if (name === 'run_scraper') {
    const res = await runScraper({
      slug: args.slug,
      input: args.input ?? {},
      proxy: args.proxy,
      country: args.country,
      useProxy: args.useProxy,
      captureOutput: true,
    });
    const limit = typeof args.maxReturnItems === 'number' ? args.maxReturnItems : 50;
    const sliced = res.items.slice(0, limit);
    return {
      isError: !res.ok && res.count === 0,
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: res.ok,
              scraper: res.scraper,
              totalCount: res.count,
              returnedCount: sliced.length,
              truncated: res.count > limit,
              items: sliced,
              ...(res.ok ? {} : { stderr: res.stderr.slice(-1500) }),
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = req;

  // Notifications have no id
  if (id === undefined || id === null) return;

  try {
    if (method === 'initialize') {
      reply(id, {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
    } else if (method === 'ping') {
      reply(id, {});
    } else if (method === 'tools/list') {
      reply(id, { tools: TOOLS });
    } else if (method === 'tools/call') {
      const result = await handleToolCall(params?.name, params?.arguments);
      reply(id, result);
    } else {
      replyError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    replyError(id, -32000, err instanceof Error ? err.message : String(err));
  }
});
