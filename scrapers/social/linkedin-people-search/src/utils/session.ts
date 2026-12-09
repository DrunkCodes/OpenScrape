import { LinkedInSession } from '../auth/linkedinSession.js';

/** Build an optional authenticated session from environment variables. */
export function sessionFromEnv(): LinkedInSession | undefined {
    const liAt = process.env.LINKEDIN_LI_AT?.trim();
    if (!liAt) return undefined;
    return new LinkedInSession({
        liAt,
        jsessionid: process.env.LINKEDIN_JSESSIONID?.trim(),
    });
}