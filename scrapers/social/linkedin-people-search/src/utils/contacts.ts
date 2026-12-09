import type { ProfileRecord } from '../types.js';
import type { ContactNetworkResult } from './contactNetwork.js';
import { buildWorkEmailGuesses } from './domainUtils.js';

export function appendEmails(record: ProfileRecord, incoming: string[], max = 8): void {
    if (!incoming.length) return;
    record.emails = [...new Set([...record.emails, ...incoming.map((e) => e.toLowerCase().trim())])].slice(0, max);
}

export function setPhoneNumber(record: ProfileRecord, phone: string | null | undefined): void {
    const trimmed = phone?.trim();
    if (!trimmed) return;
    if (!record.phoneNumber) record.phoneNumber = trimmed;
}

export function hasContactInfo(record: ProfileRecord): boolean {
    return record.emails.length > 0 || Boolean(record.phoneNumber);
}

export function applyContactCrawl(record: ProfileRecord, contact: ContactNetworkResult): void {
    appendEmails(record, contact.publishedEmails);
    if (contact.phones[0]) setPhoneNumber(record, contact.phones[0]);
    if (contact.contactPageUrl) record.contactPageUrl = contact.contactPageUrl;
    record.socialLinks = { ...record.socialLinks, ...contact.socialLinks };
    if (contact.company) record.currentCompanyInfo = contact.company;
}

export function guessWorkEmails(record: ProfileRecord, domains: string[]): void {
    if (!domains.length || !record.firstName) return;
    const hadPublished = record.emails.length > 0;
    if (hadPublished) return;
    const guesses = buildWorkEmailGuesses(record.firstName, record.lastName, domains);
    appendEmails(record, guesses);
}