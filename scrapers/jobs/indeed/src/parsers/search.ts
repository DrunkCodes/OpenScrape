import type { MosaicJobResult, MosaicSearchPayload } from '../types.js';
import { cleanText, stripHtml } from '../utils/fields.js';

const MOSAIC_RE = /window\.mosaic\.providerData\["mosaic-provider-jobcards"\]=(\{.+?\});/s;

export function extractMosaicPayload(html: string): MosaicSearchPayload | null {
    const match = MOSAIC_RE.exec(html);
    if (!match) return null;
    try {
        return JSON.parse(match[1]) as MosaicSearchPayload;
    } catch {
        return null;
    }
}

export function parseSearchResults(html: string): {
    results: MosaicJobResult[];
    totalCount: number | null;
    pageSize: number;
    csrfToken: string | null;
    mobtk: string | null;
    model: Record<string, unknown> | null;
} {
    const payload = extractMosaicPayload(html);
    const model = payload?.metaData?.mosaicProviderJobCardsModel ?? null;
    const results = model?.results ?? [];

    let totalCount: number | null = null;
    if (model?.tierSummaries?.length) {
        totalCount = model.tierSummaries.reduce((sum, tier) => sum + (tier.jobCount ?? 0), 0);
    }

    return {
        results,
        totalCount,
        pageSize: results.length > 0 ? results.length : 15,
        csrfToken: typeof model?.csrfToken === 'string' ? model.csrfToken : null,
        mobtk: typeof model?.mobtk === 'string' ? model.mobtk : null,
        model: model ? (model as Record<string, unknown>) : null,
    };
}

export function extractTaxonomyLabels(result: MosaicJobResult): string[] {
    const labels: string[] = [];
    for (const group of result.taxonomyAttributes ?? []) {
        for (const attr of group.attributes ?? []) {
            if (attr.label) labels.push(attr.label);
        }
    }
    return labels;
}

export function mosaicSalary(result: MosaicJobResult): string | null {
    const text = result.salarySnippet?.salaryText;
    return cleanText(text ?? null);
}

export function mosaicSnippet(result: MosaicJobResult): string | null {
    return stripHtml(result.snippet ?? null);
}

export function mosaicRemoteType(result: MosaicJobResult): string | null {
    const type = result.remoteWorkModel?.type;
    if (!type) return null;
    return type.replace(/_/g, ' ').toLowerCase();
}