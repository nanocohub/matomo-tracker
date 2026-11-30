import type { MatomoTrackerOptions } from './types';

const DEFAULT_HEARTBEAT_SECONDS = 15;
const DEFAULT_MAX_ERROR_EVENTS_PER_PAGE = 10;
/** Resolves a path against it only to see whether the path stays on the page's own origin. */
const PAGE_ORIGIN_PROBE = 'https://page-origin.invalid';

export interface ResolvedConfig {
  enabled: boolean;
  scriptUrl: string;
  trackerUrl: string;
  siteId: number;
  linkTracking: boolean;
  heartbeatSeconds: number | false;
  jsErrorTracking: boolean;
  keepQueryParams: ReadonlySet<string>;
  normalizePath: (path: string) => string;
  domains: string[];
  cookieDomain: string | undefined;
  requireCookieConsent: boolean;
  requestMethod: 'GET' | 'POST' | undefined;
  /** `undefined` leaves matomo.js's own default. */
  sendBeacon: boolean | undefined;
  maxErrorEventsPerPage: number;
}

export function resolveConfig(options: MatomoTrackerOptions): ResolvedConfig {
  const baseUrl = parseHttpsBaseUrl(options.url);
  const scriptUrl = resolveEndpoint(options.scriptUrl, baseUrl, 'matomo.js');
  const trackerUrl = resolveEndpoint(options.trackerUrl, baseUrl, 'matomo.php');
  const siteId = parsePositiveInteger(options.siteId);

  return {
    enabled: options.enabled !== false && scriptUrl !== null && trackerUrl !== null && siteId !== null,
    scriptUrl: scriptUrl ?? '',
    trackerUrl: trackerUrl ?? '',
    siteId: siteId ?? 0,
    linkTracking: options.linkTracking !== false,
    heartbeatSeconds: resolveHeartbeat(options.heartbeatSeconds),
    jsErrorTracking: options.jsErrorTracking === true,
    keepQueryParams: new Set(options.keepQueryParams ?? []),
    normalizePath: options.normalizePath ?? identity,
    domains: options.domains ?? [],
    cookieDomain: options.cookieDomain || undefined,
    requireCookieConsent: options.requireCookieConsent === true,
    requestMethod: options.requestMethod,
    sendBeacon: typeof options.sendBeacon === 'boolean' ? options.sendBeacon : undefined,
    maxErrorEventsPerPage: resolveErrorCap(options.maxErrorEventsPerPage),
  };
}

function identity(path: string): string {
  return path;
}

function parseHttpsBaseUrl(value: unknown): string | null {
  const parsed = typeof value === 'string' ? parseHttps(value) : null;
  return parsed === null ? null : `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

/**
 * The override when one is given, else `file` under the base URL. A blank override counts as none, so an unset
 * env var falls back to `url`. An invalid one returns `null` and disables the tracker rather than bypass the proxy.
 */
function resolveEndpoint(override: unknown, baseUrl: string | null, file: string): string | null {
  const value = typeof override === 'string' ? override.trim() : override;
  if (value === undefined || value === null || value === '') return baseUrl === null ? null : `${baseUrl}/${file}`;
  if (typeof value !== 'string') return null;
  return value.startsWith('/') ? parseSameOriginPath(value) : parseHttpsUrl(value);
}

/**
 * A path such as `/api/pulse`, as long as the browser resolves it on the page's own origin (`//host` does not).
 * The normalized path is checked too: removing dot segments turns `/.//host/x` into `//host/x`, another host again.
 */
function parseSameOriginPath(value: string): string | null {
  const parsed = parseHttps(value, PAGE_ORIGIN_PROBE);
  if (parsed?.origin !== PAGE_ORIGIN_PROBE || parsed.pathname.startsWith('//')) return null;
  return `${parsed.pathname}${parsed.search}`;
}

function parseHttpsUrl(value: string): string | null {
  const parsed = parseHttps(value);
  return parsed === null ? null : `${parsed.origin}${parsed.pathname}${parsed.search}`;
}

function parseHttps(value: string, base?: string): URL | null {
  try {
    const parsed = new URL(value.trim(), base);
    return parsed.protocol === 'https:' ? parsed : null;
  } catch {
    return null;
  }
}

function parsePositiveInteger(value: unknown): number | null {
  const parsed = typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : value;
  return typeof parsed === 'number' && Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function resolveHeartbeat(value: number | false | undefined): number | false {
  if (value === undefined) return DEFAULT_HEARTBEAT_SECONDS;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : false;
}

function resolveErrorCap(value: number | undefined): number {
  const isValid = typeof value === 'number' && Number.isInteger(value) && value >= 0;
  return isValid ? value : DEFAULT_MAX_ERROR_EVENTS_PER_PAGE;
}
