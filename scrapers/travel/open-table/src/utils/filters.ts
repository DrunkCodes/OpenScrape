const BLOCKED_EMAIL_DOMAINS = new Set([
    'opentable.com',
    'opentable.fr',
    'opentable.de',
    'opentable.co.uk',
    'example.com',
    'domain.com',
]);

/** Remove obviously-non-actionable emails (platform/system addresses). */
export function isUsableEmail(email: string): boolean {
    const lower = email.toLowerCase();
    const [local, domain] = lower.split('@');
    if (!local || !domain) return false;
    if (BLOCKED_EMAIL_DOMAINS.has(domain)) return false;
    if (/(^|[^a-z])(noreply|no-reply|donotreply|mailer-daemon|postmaster)/.test(local)) return false;
    if (/(example|yourdomain|domain|sentry|wixpress|localhost)/.test(domain)) return false;
    return true;
}
