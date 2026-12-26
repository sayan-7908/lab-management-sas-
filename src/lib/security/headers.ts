/**
 * Centralised security response headers (Phase 7).
 *
 * Static headers are also configured in `next.config.ts` so every route
 * (including static assets) receives them. The per-request CSP is generated
 * by the proxy so that Next.js can attach the nonce to framework scripts.
 */

export const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-DNS-Prefetch-Control": "off",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
} as const;

export const STATIC_SECURITY_HEADER_LIST = Object.entries(SECURITY_HEADERS).map(
  ([key, value]) => ({ key, value }),
);

export interface ContentSecurityPolicyOptions {
  nonce?: string;
  /** Development adds eval/websocket allowances required by Next.js HMR. */
  development?: boolean;
  /** Emitted only for HTTPS origins so local HTTP verification is not upgraded. */
  upgradeInsecureRequests?: boolean;
}

/**
 * Builds the application Content Security Policy.
 *
 * Scripts use a per-request nonce plus `strict-dynamic`; Next.js extracts the
 * nonce from this header during SSR and applies it to its script tags. Styles
 * allow `'unsafe-inline'` because React/Recharts emit style attributes that
 * cannot carry per-request nonces. Workers allow `blob:` for the Monaco code
 * editor. No third-party origins are allowed.
 */
export function buildContentSecurityPolicy(
  options: ContentSecurityPolicyOptions = {},
): string {
  const { nonce, development = false, upgradeInsecureRequests = false } = options;
  const scriptSource = nonce
    ? `'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`
    : `'self'${development ? " 'unsafe-eval'" : ""}`;
  const connectSource = development ? "'self' ws: wss:" : "'self'";

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSource}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connectSource}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "media-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "frame-src 'none'",
  ];

  if (upgradeInsecureRequests) {
    directives.push("upgrade-insecure-requests");
  }

  return directives.join("; ");
}

/**
 * CSP for JSON/API responses: no subresources, no framing, no plugins.
 * A nonce-based document CSP would be irrelevant and unnecessarily large.
 */
export const API_CONTENT_SECURITY_POLICY =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

export function applySecurityHeaders(
  headers: Headers,
  options: { contentSecurityPolicy?: string } = {},
): void {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(key, value);
  }
  if (options.contentSecurityPolicy) {
    headers.set("Content-Security-Policy", options.contentSecurityPolicy);
  }
}
