// ============================================================================
// Proxy Manager - Sticky residential sessions
// ============================================================================

import type { ProxyConfig, SessionState } from '../types.js';

export class ProxyManager {
    private config: ProxyConfig | null;
    private sessions: Map<number, SessionState> = new Map();
    private nextSessionIndex = 0;

    constructor(config?: ProxyConfig) {
        this.config = config || null;
    }

    /**
     * Generate a unique session ID for sticky routing.
     */
    generateSessionId(): string {
        return `avvo${Math.random().toString(36).slice(2, 10)}`;
    }

    /**
     * Build a proxy URL for a sticky session.
     * Format: http://{login}__cr.{country}__sessid.{sessionId}:{password}@{host}:{port}
     *
     * SECRECY RULE: the URL embeds credentials — never log or export it.
     */
    buildProxyUrl(sessionId?: string): string | undefined {
        if (!this.config) return undefined;

        const sid = sessionId || this.generateSessionId();
        const { username, password, host, port, country } = this.config;
        const formattedUsername = `${username}__cr.${country}__sessid.${sid}`;

        return `http://${formattedUsername}:${password}@${host}:${port}`;
    }

    /**
     * Get or create a session slot for sticky proxying.
     */
    getSession(index?: number): SessionState {
        const poolSize = this.config?.poolSize || 1;
        const idx = (index !== undefined ? index : this.nextSessionIndex) % poolSize;

        if (!this.sessions.has(idx)) {
            this.sessions.set(idx, {
                sessionId: this.generateSessionId(),
                cookies: {},
                lastRequestTime: 0,
            });
        }

        this.nextSessionIndex = (this.nextSessionIndex + 1) % poolSize;
        return this.sessions.get(idx)!;
    }

    /**
     * Rotate to a NEW session (on blocked attempts). A banned session is
     * replaced, never recycled back into the pool.
     */
    rotateSession(): SessionState {
        const poolSize = this.config?.poolSize || 1;
        const newIndex = (this.nextSessionIndex + 1) % poolSize;
        this.nextSessionIndex = newIndex;
        const session: SessionState = {
            sessionId: this.generateSessionId(),
            cookies: {},
            lastRequestTime: 0,
        };
        this.sessions.set(newIndex, session);
        return session;
    }

    /**
     * Update cookies for a session slot.
     */
    updateCookies(index: number, cookies: Record<string, string>): void {
        const session = this.sessions.get(index);
        if (session) {
            session.cookies = { ...session.cookies, ...cookies };
        }
    }

    get isEnabled(): boolean {
        return this.config !== null;
    }
}
