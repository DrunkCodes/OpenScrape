import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const DEBUG_DIR = resolve(process.cwd(), 'output', 'debug-html');

export function shouldSaveDebugHtml(): boolean {
    return process.env.WALMART_DEBUG_HTML === '1' || process.env.WALMART_DEBUG_HTML === 'true';
}

export function saveDebugHtml(label: string, html: string): string | null {
    if (!shouldSaveDebugHtml()) return null;

    mkdirSync(DEBUG_DIR, { recursive: true });
    const safe = label.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80);
    const file = resolve(DEBUG_DIR, `${safe}-${Date.now()}.html`);
    writeFileSync(file, html, 'utf-8');
    return file;
}

export function saveDebugHtmlIfNeeded(label: string, html: string, resultCount: number): string | null {
    if (resultCount > 0 && !shouldSaveDebugHtml()) return null;
    return saveDebugHtml(label, html);
}

export function debugHtmlDirExists(): boolean {
    return existsSync(DEBUG_DIR);
}