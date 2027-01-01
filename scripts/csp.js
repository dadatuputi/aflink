// Content-Security-Policy for the built pages, as a <meta> tag: GitHub Pages
// cannot send the header.
import crypto from 'node:crypto'

// Google's list for Analytics without its ads features:
// https://developers.google.com/tag-platform/security/guides/csp
const TAG = 'https://www.googletagmanager.com'
const ANALYTICS = `${TAG} https://*.google-analytics.com`

// The templates mark their own inline scripts with this, a new value for every
// build, so a script that came in with link text gets no hash and cannot run
export const OURS = crypto.randomUUID()
const OUR_SCRIPT = new RegExp(`<script data-ours="${OURS}">([\\s\\S]*?)</script>`, 'g')

const scriptHashes = html => [...html.matchAll(OUR_SCRIPT)]
  .map(([, code]) => `'sha256-${crypto.createHash('sha256').update(code).digest('base64')}'`)

// The spam check on /suggest, the one page that loads it
// https://developers.cloudflare.com/turnstile/reference/content-security-policy/
export const TURNSTILE = 'https://challenges.cloudflare.com'

// Trusted Types: script addresses must pass this check, and text can never
// become HTML or code. The spam check adds its own script and can replace it.
const trustedTypes = turnstile => `<script data-ours="${OURS}">window.trustedTypes?.createPolicy('default', { createScriptURL (url) {
  const { origin, pathname } = new URL(url, location.href)
  if (origin === location.origin && pathname === '/sw.js'${turnstile ? ` || origin === '${TURNSTILE}'` : ''}) return url
} })</script>`

// Puts the page's policy right after <meta charset>, ahead of everything it
// governs. turnstile: the page has the spam check. forms: it opens /suggest
// over itself.
export function addCsp (page, { turnstile = false, forms = false } = {}) {
  const charset = '<meta charset="utf-8">'
  if (!page.includes(charset)) throw new Error('no <meta charset> to put the Content-Security-Policy after')
  const html = page.replace(charset, () => charset + trustedTypes(turnstile))
  const policy = [
    "default-src 'self'",
    `script-src ${[...new Set(scriptHashes(html))].join(' ')} ${TAG}${turnstile ? ` ${TURNSTILE}` : ''}`,
    ...(turnstile || forms ? [`frame-src${forms ? " 'self'" : ''}${turnstile ? ` ${TURNSTILE}` : ''}`] : []),
    "worker-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: ${ANALYTICS}`,
    `connect-src 'self' ${ANALYTICS} https://*.google.com`,
    "base-uri 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "require-trusted-types-for 'script'",
    // Google's tag makes the second one
    'trusted-types default goog#html',
  ].join('; ')
  // Cloudflare's Rocket Loader rewrites a script without data-cfasync="false",
  // and the policy then blocks it
  return html.replaceAll(` data-ours="${OURS}"`, ' data-cfasync="false"').replace(charset, () => `${charset}<meta http-equiv="Content-Security-Policy" content="${policy}">`)
}
