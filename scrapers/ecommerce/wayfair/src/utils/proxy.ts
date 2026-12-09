export interface ProxyEnvConfig { host: string; port: string; username?: string; password?: string; country?: string; poolSize?: number; }

export function readProxyEnv(): ProxyEnvConfig | null {
  const host = process.env.PROXY_HOST;
  const port = process.env.PROXY_PORT;
  if (!host || !port) return null;
  return {
    host, port,
    username: process.env.PROXY_USERNAME,
    password: process.env.PROXY_PASSWORD,
    country: process.env.PROXY_COUNTRY || 'us',
    poolSize: parseInt(process.env.PROXY_POOL_SIZE || '6'),
  };
}

export function buildProxyUrl(config: ProxyEnvConfig, sessionId?: string): string {
  let user = config.username || '';
  if (config.country && user) user = `${user}__cr.${config.country}`;
  if (sessionId) user = `${user}__sessid.${sessionId}`;
  if (user && config.password) return `http://${encodeURIComponent(user)}:${encodeURIComponent(config.password)}@${config.host}:${config.port}`;
  return `http://${config.host}:${config.port}`;
}

export function buildRotatingProxyUrls(config: ProxyEnvConfig): string[] {
  const n = config.poolSize || 6;
  // For pure rotating proxies (new IP on every request to the same URL),
  // do NOT add __sessid. The provider rotates the exit IP automatically.
  // We still create multiple identical URLs so Crawlee rotates between "connections".
  return Array.from({ length: n }, () => buildProxyUrl(config, undefined));
}
