#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SCRAPERS_DIR = join(REPO_ROOT, 'scrapers');
const CATALOG_OUT = join(REPO_ROOT, 'catalog.json');

const CATEGORY_META = {
  directories: {
    label: 'Local & Business Directories',
    description: 'Maps, local business listings, reviews, and B2B/B2C yellow-page directories worldwide.',
  },
  jobs: {
    label: 'Jobs & Recruiting',
    description: 'Job boards, remote work platforms, ATS boards (Greenhouse, Lever), and career portals.',
  },
  ecommerce: {
    label: 'E-Commerce & Marketplaces',
    description: 'Retail giants, resale/secondhand fashion marketplaces, classifieds, and Shopify stores.',
  },
  social: {
    label: 'Social & Community',
    description: 'Real-time posts, creators, comments, sentiment, lead intent, and keyword monitoring across X, Reddit, TikTok, and LinkedIn.',
  },
  'b2b-finance': {
    label: 'B2B, Tech & Finance',
    description: 'Company registries, SaaS reviews, startup databases, crypto, prediction markets, and app store charts.',
  },
  'home-services': {
    label: 'Home Services & Trades',
    description: 'Contractors, pros, home improvement directories, and service marketplaces.',
  },
  travel: {
    label: 'Travel & Hospitality',
    description: 'Hotels, vacation rentals, restaurants, reservations, and travel reviews.',
  },
  'healthcare-legal': {
    label: 'Healthcare & Legal',
    description: 'Doctors, therapists, attorneys, ratings, and practice directories.',
  },
  'real-estate': {
    label: 'Real Estate',
    description: 'Homes for sale, rentals, agents, and property market data.',
  },
};

function cleanDescription(raw, fallbackName) {
  if (!raw || typeof raw !== 'string') return `Real-time web scraper for ${fallbackName}.`;
  let desc = raw
    .replace(/^Apify Actor for\s+/i, 'Real-time scraper for ')
    .replace(/\bApify Actor\b/gi, 'scraper')
    .replace(/\s+/g, ' ')
    .trim();
  if (!desc.endsWith('.')) desc += '.';
  return desc;
}

function titleCaseFromSlug(slug) {
  const special = {
    'google-maps': 'Google Maps',
    'apple-maps': 'Apple Maps',
    'bing-maps': 'Bing Maps',
    'bbb': 'BBB (Better Business Bureau)',
    'x-twitter': 'X (Twitter)',
    'x-content-publisher': 'X Content Publisher',
    'x-followers-and-following': 'X Followers & Following',
    'x-keyword-monitor': 'X Keyword Monitor',
    'x-lists-manager': 'X Lists Manager',
    'x-lead-intent-finder': 'X Lead & Intent Finder',
    'ebay': 'eBay',
    'g2': 'G2',
    'cwjobs': 'CWJobs',
    'efinancialcareers': 'eFinancialCareers',
    'linkedin': 'LinkedIn',
    'linkedin-jobs': 'LinkedIn Jobs',
    'linkedin-people-search': 'LinkedIn People Search',
    'linkedin-posts-search': 'LinkedIn Posts Search',
    'tiktok': 'TikTok',
    'tiktok-comments': 'TikTok Comments',
    'tiktok-creator-search': 'TikTok Creator Search',
    'tiktok-search': 'TikTok Search',
    'remoteok': 'Remote OK',
    'stockx': 'StockX',
    'therealreal': 'TheRealReal',
    'thredup': 'ThredUp',
    'shopgoodwill': 'ShopGoodwill',
    'offerup': 'OfferUp',
    'mapquest': 'MapQuest',
    'pagesjaunes': 'PagesJaunes',
    'truelocal': 'TrueLocal',
    'opencorporates': 'OpenCorporates',
    'coingecko': 'CoinGecko',
    'open-table': 'OpenTable',
    'home-advisor': 'HomeAdvisor',
    'yellow-pages-us': 'YellowPages US',
    'yellow-pages-ca': 'Yellow Pages Canada',
    'realtor': 'Realtor.com',
  };
  if (special[slug]) return special[slug];
  return slug
    .split('-')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

function generate() {
  const categories = [];
  const scrapers = [];

  const catDirs = readdirSync(SCRAPERS_DIR)
    .filter((name) => statSync(join(SCRAPERS_DIR, name)).isDirectory())
    .sort((a, b) => {
      const order = Object.keys(CATEGORY_META);
      return (order.indexOf(a) === -1 ? 99 : order.indexOf(a)) - (order.indexOf(b) === -1 ? 99 : order.indexOf(b));
    });

  for (const catId of catDirs) {
    const catPath = join(SCRAPERS_DIR, catId);
    const meta = CATEGORY_META[catId] ?? { label: catId, description: '' };
    const slugDirs = readdirSync(catPath)
      .filter((name) => statSync(join(catPath, name)).isDirectory())
      .sort();

    for (const slug of slugDirs) {
      const dir = join(catPath, slug);
      const pkgPath = join(dir, 'package.json');
      const schemaFile = join(dir, '.actor', 'input_schema.json');
      const hasSchema = existsSync(schemaFile);

      let pkg = {};
      if (existsSync(pkgPath)) {
        try {
          pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
        } catch {
          pkg = {};
        }
      }

      let schema = null;
      if (hasSchema) {
        try {
          schema = JSON.parse(readFileSync(schemaFile, 'utf-8'));
        } catch {
          schema = null;
        }
      }

      let entrypoint = 'src/localMain.ts';
      if (!existsSync(join(dir, 'src', 'localMain.ts'))) {
        if (existsSync(join(dir, 'src', 'main.ts'))) entrypoint = 'src/main.ts';
        else if (existsSync(join(dir, 'src', 'index.ts'))) entrypoint = 'src/index.ts';
      }

      const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
      const usesPlaywright = Boolean(deps.playwright || deps['playwright-core']);
      const inputKeys = schema?.properties ? Object.keys(schema.properties) : [];
      const requiredKeys = Array.isArray(schema?.required) ? schema.required : [];

      const name = titleCaseFromSlug(slug);
      const description = cleanDescription(pkg.description || schema?.description, name);

      const tags = Array.from(
        new Set([
          catId,
          ...slug.split('-'),
          usesPlaywright ? 'playwright' : 'http',
          'real-time',
        ]),
      );

      scrapers.push({
        slug,
        name,
        category: catId,
        categoryLabel: meta.label,
        description,
        path: `scrapers/${catId}/${slug}`,
        entrypoint,
        schemaPath: hasSchema ? `scrapers/${catId}/${slug}/.actor/input_schema.json` : null,
        hasReadme: existsSync(join(dir, 'README.md')),
        usesPlaywright,
        inputKeys,
        requiredKeys,
        tags,
      });
    }

    categories.push({
      id: catId,
      label: meta.label,
      description: meta.description,
      count: slugDirs.length,
    });
  }

  const catalog = {
    name: 'OpenScrape',
    version: '1.0.0',
    generatedAt: new Date().toISOString(),
    totalScrapers: scrapers.length,
    categories,
    scrapers,
  };

  writeFileSync(CATALOG_OUT, JSON.stringify(catalog, null, 2) + '\n', 'utf-8');
  console.log(`Generated catalog.json with ${scrapers.length} scrapers across ${categories.length} categories.`);
}

generate();
