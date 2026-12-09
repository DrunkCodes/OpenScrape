import * as cheerio from 'cheerio';
import type { AgentResult } from '../types.js';

export function parseAgentSearchResults(html: string): AgentResult[] {
    const $ = cheerio.load(html);
    const results: AgentResult[] = [];

    const jsonResults = extractFromEmbeddedJson($);
    if (jsonResults.length > 0) return jsonResults;

    const cards = $('[data-testid="agent-card"], [class*="AgentCard"], [class*="agent-card"], .BaseAgentCard');
    cards.each((_: any, el: any) => {
        const card = $(el);
        const result = parseAgentCard($, card);
        if (result) results.push(result);
    });

    if (results.length === 0) {
        $('article, [role="listitem"], .agent-listing').each((_: any, el: any) => {
            const card = $(el);
            const result = parseAgentCard($, card);
            if (result) results.push(result);
        });
    }

    return results;
}

function extractFromEmbeddedJson($: cheerio.CheerioAPI): AgentResult[] {
    const results: AgentResult[] = [];

    const nextDataScript = $('#__NEXT_DATA__').html();
    if (nextDataScript) {
        try {
            const data = JSON.parse(nextDataScript);
            const agentResults = findAgentResults(data);
            if (agentResults) {
                for (const item of agentResults) {
                    const mapped = mapAgentResult(item);
                    if (mapped) results.push(mapped);
                }
            }
        } catch { /* ignore */ }
    }

    $('script[type="application/json"]').each((_: any, el: any) => {
        try {
            const data = JSON.parse($(el).html() ?? '');
            const agentResults = findAgentResults(data);
            if (agentResults) {
                for (const item of agentResults) {
                    const mapped = mapAgentResult(item);
                    if (mapped) results.push(mapped);
                }
            }
        } catch { /* ignore */ }
    });

    return results;
}

function findAgentResults(data: Record<string, unknown>): Record<string, unknown>[] | null {
    const paths = [
        ['data', 'agents', 'results'],
        ['props', 'pageProps', 'agents'],
        ['agents'],
        ['data', 'agents'],
        ['searchResults', 'agents'],
    ];

    for (const path of paths) {
        let current: any = data;
        for (const key of path) {
            if (current && typeof current === 'object' && key in current) {
                current = current[key];
            } else {
                current = null;
                break;
            }
        }
        if (Array.isArray(current) && current.length > 0) {
            return current as Record<string, unknown>[];
        }
    }

    return null;
}

function mapAgentResult(item: Record<string, unknown>): AgentResult | null {
    try {
        const photo: any = item.photo || {};
        const brokerage: any = item.brokerage || item.office || {};
        const agentId = String(item.agent_id || item.advertiser_id || item.id || '');
        if (!agentId) return null;

        const name = String(item.full_name || item.name || `${item.first_name || ''} ${item.last_name || ''}`.trim());
        if (!name) return null;

        return {
            featureType: 'agent_search',
            agentId,
            name,
            firstName: String(item.first_name || ''),
            lastName: String(item.last_name || ''),
            title: String(item.title || item.designations || ''),
            photo: String(photo.href || photo.url || item.photo || ''),
            phone: String(item.phone || item.contact_number || item.mobile_phone || ''),
            url: String(item.href || item.profile_url || item.url || ''),
            brokerage: String(item.office_name || brokerage.name || ''),
            rating: typeof item.review_score === 'number' ? item.review_score : typeof item.rating === 'number' ? item.rating : undefined,
            reviewCount: typeof item.review_count === 'number' ? item.review_count : undefined,
            languages: Array.isArray(item.languages) ? item.languages.map(String) : undefined,
            specializations: Array.isArray(item.specializations) ? item.specializations.map(String) : undefined,
            experience: typeof item.years_of_experience === 'number' ? item.years_of_experience : undefined,
            transactionCount: typeof item.transaction_count === 'number' ? item.transaction_count : undefined,
            serviceAreas: Array.isArray(item.service_areas) ? item.service_areas.map(String) : undefined,
            about: String(item.about_me || item.bio || ''),
            scrapedAt: new Date().toISOString(),
        };
    } catch {
        return null;
    }
}

function parseAgentCard($: cheerio.CheerioAPI, card: cheerio.Cheerio<any>): AgentResult | null {
    try {
        const link = card.find('a[href*="/realestateagents/"]').attr('href') ||
            card.find('a[data-testid="agent-card-link"]').attr('href') || '';
        const agentId = link.match(/(\d+)$/)?.[1] || '';
        if (!agentId && !link) return null;

        const name = card.find('[data-testid="agent-name"], [class*="agent-name"], h2, h3').first().text().trim();
        if (!name) return null;

        const phone = card.find('[data-testid="agent-phone"], [class*="phone"], a[href^="tel:"]').first().text().trim();
        const img = card.find('img').first().attr('src') || '';
        const brokerage = card.find('[class*="brokerage"], [class*="office"], [data-testid="agent-office"]').first().text().trim();

        const ratingText = card.find('[class*="rating"], [data-testid="agent-rating"]').first().text();
        const rating = parseFloat(ratingText.match(/(\d+\.?\d*)/)?.[1] || '') || undefined;
        const reviewCount = parseInt(card.text().match(/(\d+)\s*review/i)?.[1] || '0', 10) || undefined;

        return {
            featureType: 'agent_search',
            agentId,
            name,
            photo: img || undefined,
            phone: phone || undefined,
            url: link.startsWith('http') ? link : `https://www.realtor.com${link}`,
            brokerage: brokerage || undefined,
            rating,
            reviewCount,
            scrapedAt: new Date().toISOString(),
        };
    } catch {
        return null;
    }
}