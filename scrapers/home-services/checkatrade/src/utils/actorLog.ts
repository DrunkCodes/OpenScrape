/**
 * The actor's logging surface. Every message written by the run goes through
 * this factory so that no raw error, address, host, or internal detail can leak
 * into the run log. Callers pass fixed sentences (see utils/safeLog.ts) or
 * progress text only.
 */
import { log } from 'apify';
import type { RunLogger } from '../types.js';
import { FailureMessages } from './safeLog.js';

/** Strip anything that looks like an address, credential, or error dump. */
export function scrubMessage(message: string): string {
    return String(message ?? '')
        .replace(/https?:\/\/\S+/gi, '[link]')
        .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/gi, '[contact]')
        .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '[host]')
        .replace(/\b(?:proxy|token|password|secret)=\S+/gi, '[redacted]')
        .slice(0, 500);
}

/** Fixed sentence used whenever an unexpected failure would otherwise surface. */
export function safeErrorSentence(): string {
    return FailureMessages.unexpected;
}

export function createActorLogger(): RunLogger {
    return {
        info: (message: string) => log.info(scrubMessage(message)),
        warning: (message: string) => log.warning(scrubMessage(message)),
        error: (message: string) => log.error(scrubMessage(message)),
    };
}

export function createConsoleLogger(): RunLogger {
    return {
        info: (message: string) => console.log(`[INFO] ${scrubMessage(message)}`),
        warning: (message: string) => console.warn(`[WARN] ${scrubMessage(message)}`),
        error: (message: string) => console.error(`[ERROR] ${scrubMessage(message)}`),
    };
}
