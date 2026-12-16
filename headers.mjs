// Security headers: used by the dev server and written to dist/_headers for static hosting (Netlify / Cloudflare Pages format).
// 'wasm-unsafe-eval' lets MediaPipe compile its WebAssembly; no 'unsafe-eval', no third-party origins.
export const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: mediastream:; connect-src 'self'; worker-src 'self' blob:; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=()',
  'cross-origin-opener-policy': 'same-origin',
  // Browsers ignore it over plain http (localhost), so the dev server can send it too. No includeSubDomains/preload:
  // the parent sslip.io name hosts other apps this site does not own.
  'strict-transport-security': 'max-age=31536000',
};
