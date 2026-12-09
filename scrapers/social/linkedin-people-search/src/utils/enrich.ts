import type { NormalizedInput, ProfileRecord, RunContext } from '../types.js';
import type { LinkedInClient } from './linkedinClient.js';
import { applyContactCrawl, guessWorkEmails } from './contacts.js';
import { crawlContactNetwork } from './contactNetwork.js';
import { applyIdentityDiscovery, resolveIdentityContacts } from './identityResolver.js';
import { LogMessages } from './actorLog.js';

export async function applyProfileEnrichment(
    record: ProfileRecord,
    input: NormalizedInput,
    client: LinkedInClient,
    ctx: RunContext,
): Promise<void> {
    if (!input.findContacts) return;

    const label = record.fullName ?? record.publicIdentifier ?? 'profile';
    ctx.log.info(LogMessages.contactLookup(label));

    const identityTask = ctx.webSearch && record.fullName
        ? resolveIdentityContacts(record, client, ctx.webSearch)
            .then((discovery) => applyIdentityDiscovery(record, discovery, input.includeRaw))
            .catch(() => undefined)
        : Promise.resolve();

    const crawlTask = crawlContactNetwork(record, client);

    const [, contact] = await Promise.all([identityTask, crawlTask]);

    applyContactCrawl(record, contact);

    const domains = [...new Set([...contact.emailDomains])];
    guessWorkEmails(record, domains);
}