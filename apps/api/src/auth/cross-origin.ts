/**
 * Whether a browser sent this request from a page on another origin. With auth off nothing else
 * stops such a page: a form post, or a post with no body, needs no CORS preflight, and a
 * WebSocket is not subject to CORS at all. Callers that are not browsers (Uptime Kuma, CI,
 * curl) send neither header.
 */
export function isCrossOrigin(headers: Record<string, string | string[] | undefined>): boolean {
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

  // Set by the browser, and right behind any proxy. Absent over plain HTTP, except to localhost.
  const site = first(headers['sec-fetch-site']);
  if (site) return site !== 'same-origin' && site !== 'none';

  const origin = first(headers.origin);
  if (!origin) return false;

  // "null", from a sandboxed or local page, does not parse.
  if (!URL.canParse(origin)) return true;

  // A page cannot set X-Forwarded-Host without a preflight, which nothing here answers.
  const host = new URL(origin).host;

  return [headers.host, headers['x-forwarded-host']].every((value) => first(value)?.toLowerCase() !== host);
}
