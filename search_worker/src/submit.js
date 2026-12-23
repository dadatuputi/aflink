// POST /submit: getlinks.js sends a portal page's link list here, straight
// from the AF Portal, and this starts the Portal Sync workflow, which merges
// it and opens (or updates) a pull request for review.
//
// The endpoint is public, so it trusts nothing it is sent. It accepts only a
// list in the links_af.json shape from a known portal page, re-serializes just
// the fields the sync reads, caps size and rate, and ignores repeats. The one
// secret, GITHUB_DISPATCH_TOKEN, is a fine-grained token with Actions: write
// on the aflink repo alone: enough to start a workflow, not to push code.
// Nothing here changes the site; the workflow's pull request still needs a
// human to merge it.

import { stripContactInfo } from './contact-info.js'

export const ORIGINS = ['https://www.my.af.mil', 'https://my.af.mil']
// Portal pages the sync accepts. A new page is added here (and in the Update
// AF Links issue form) once someone has looked at it.
export const KNOWN_SOURCES = [
  'index:manageApplications',                       // Applications A-Z
  'quicklinks:p44C00E3C94DB4A210194DC84A9E10002',   // Home: Temporary Links Information
  'quicklinks:pAF429CFD945FB19F0194605EE6410002',   // Career and Training links
  'quicklinks:pAF429CFD945FB19F019460FC9A650026',   // Life and Fitness Quick Links
]
export const LIMITS = {
  bodyBytes: 512 * 1024,
  categories: 60,
  links: 2000,
  title: 300,
  url: 2000,
  description: 2000,
  perIpPerHour: 6,
  perDay: 40,
}
const CONTENT_ID = /^c[0-9A-F]{32}$/
const DEFAULT_REPO = 'dadatuputi/aflink'
const WORKFLOW = 'portal_sync.yml'
const HOUR = 60 * 60
const DAY = 24 * HOUR
// Long enough to absorb a double run of getlinks.js, short enough to retry a
// sync that failed
const REPEAT_WINDOW = 15 * 60

const json = (status, body, origin) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json;charset=UTF-8', ...cors(origin) },
})

const cors = origin => ORIGINS.includes(origin) ? {
  'access-control-allow-origin': origin,
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'vary': 'origin',
} : {}

// https://www.my.af.mil@example.com opens example.com; also true if unparseable
const hasUserInfo = url => {
  try {
    const { username, password } = new URL(url)
    return !!(username || password)
  } catch {
    return true
  }
}

// The payload as the sync will see it: known fields only, every value checked.
// getlinks.js sends every list at once as { pages: [{ source,
// afpCategorizedLinksDto }] }; a single { source, afpCategorizedLinksDto } is
// one page. Returns { pages: [{ source, links, skipped }], skipped } or throws with a
// message safe to send back. A link with an unusable title or URL is left out
// and its contentId put in `skipped`, so it cannot hold back the rest and the
// merge knows the page still lists it.
export function sanitize(body) {
  if (!body || typeof body !== 'object') throw new Error('Expected a JSON object')
  const raw = Array.isArray(body.pages) ? body.pages : [body]
  if (raw.length === 0 || raw.length > KNOWN_SOURCES.length) throw new Error(`Expected 1 to ${KNOWN_SOURCES.length} pages`)
  const sources = new Set()
  const seen = new Set()
  let skipped = []
  let count = 0
  const pages = raw.map(page => {
    if (!page || typeof page !== 'object') throw new Error('Bad page entry')
    const { source } = page
    if (!KNOWN_SOURCES.includes(source)) throw new Error('Unknown portal page; getlinks.js only submits the lists it knows')
    if (sources.has(source)) throw new Error(`Page ${source} sent twice`)
    sources.add(source)
    seen.clear()
    // Already left out by the worker, when this runs again in the workflow
    const earlier = Array.isArray(page.skipped) ? page.skipped : []
    skipped = earlier.slice(0, LIMITS.links).filter(id => typeof id === 'string' && CONTENT_ID.test(id))
    return { source, links: sanitizeLinks(page, source), skipped }
  })
  return { pages, skipped: pages.flatMap(p => p.skipped) }

  function sanitizeLinks(page, source) {
  const groups = page.afpCategorizedLinksDto?.links
  if (!groups || typeof groups !== 'object' || Array.isArray(groups)) throw new Error(`Missing afpCategorizedLinksDto.links for ${source}`)
  const names = Object.keys(groups)
  if (names.length === 0 || names.length > LIMITS.categories) throw new Error(`Expected 1 to ${LIMITS.categories} categories for ${source}`)

  const links = {}
  let pageCount = 0
  for (const name of names) {
    if (typeof name !== 'string' || !name.trim() || name.length > LIMITS.title || /[\r\n]/.test(name)) throw new Error('Bad category name')
    const items = groups[name]
    if (!Array.isArray(items)) throw new Error(`Category ${JSON.stringify(name)} is not a list`)
    links[name] = items.flatMap(item => {
      if (++count > LIMITS.links) throw new Error(`More than ${LIMITS.links} links`)
      if (!item || typeof item !== 'object') throw new Error('Bad link entry')
      const { contentId, title, link } = item
      if (typeof contentId !== 'string' || !CONTENT_ID.test(contentId)) throw new Error('Bad contentId')
      if (seen.has(contentId)) throw new Error(`Duplicate contentId ${contentId}`)
      seen.add(contentId)
      if (typeof title !== 'string' || !title.trim() || title.length > LIMITS.title) return skip(contentId)
      if (typeof link !== 'string' || link.length > LIMITS.url || !(link.startsWith('/') || /^https?:\/\/[^\s]+$/i.test(link))) return skip(contentId)
      if (!link.startsWith('/') && hasUserInfo(link)) return skip(contentId)
      const clean = { title: title.replace(/\s+/g, ' ').trim(), link: link.trim(), contentId }
      if (item.type === 'application' || item.type === 'portalFavorite') clean.type = item.type
      if (typeof item.exitLinkReferrer === 'string' && item.exitLinkReferrer.length <= LIMITS.url) clean.exitLinkReferrer = item.exitLinkReferrer
      if (typeof item.url === 'boolean') clean.url = item.url
      if (typeof item.renderedAsFile === 'boolean') clean.renderedAsFile = item.renderedAsFile
      if (typeof item.lastModified === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.lastModified)) clean.lastModified = item.lastModified
      // Plain text only: the page renders it as text, but keep markup out of the data
      // and no contact info
      if (typeof item.description === 'string' && item.description.trim() && item.description.length <= LIMITS.description && !/[<>]/.test(item.description)) {
        const description = stripContactInfo(item.description)
        if (description) clean.description = description
      }
      pageCount++
      return [clean]
    })
    if (links[name].length === 0) delete links[name]
  }
  if (pageCount === 0) throw new Error(`No links for ${source}`)
  return links
  }

  function skip(contentId) {
    skipped.push(contentId)
    return []
  }
}

// " Left out ..." for the submitter, or '' when every link was kept
export const skippedNote = skipped => skipped.length === 0 ? ''
  : ` Left out ${skipped.length} link(s) with an unusable title or URL: ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ', ...' : ''}.`

// sanitize()'s result in the shape the sync workflow and af-merge.js read
export const serialize = ({ pages }) =>
  JSON.stringify({ pages: pages.map(p => ({ source: p.source, skipped: p.skipped.length ? p.skipped : undefined, afpCategorizedLinksDto: { links: p.links } })) })

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}

// gzip + base64, the encoding the issue form already uses, so the workflow
// decodes both routes the same way
async function pack(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

// GET /submission/<id>: the packed payload a submission stored, for the
// Portal Sync workflow. Gone after a day.
export async function handleSubmission(request, env, id) {
  if (request.method !== 'GET') return new Response('GET only', { status: 405 })
  if (!/^[0-9a-f]{32}$/.test(id)) return new Response('', { status: 404 })
  const packed = await env.LINKS.get(`submit:payload:${id}`)
  if (!packed) return new Response('', { status: 404 })
  return new Response(packed, { status: 200, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } })
}

// KV counters: eventually consistent, which is fine for a nuisance limit.
// Only a submission that starts a workflow run counts against them, so
// rejected and repeated submissions cannot spend the budget. The hour or day is
// part of the key, so each window starts from zero.
const atLimit = async (env, key, limit) => (Number(await env.LINKS.get(key)) || 0) >= limit
async function bump(env, key, ttl) {
  const n = Number(await env.LINKS.get(key)) || 0
  await env.LINKS.put(key, String(n + 1), { expirationTtl: ttl })
}

export async function handleSubmit(request, env) {
  const origin = request.headers.get('origin') || ''
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) })
  if (request.method !== 'POST') return json(405, { ok: false, error: 'POST only' }, origin)
  if (!ORIGINS.includes(origin)) return json(403, { ok: false, error: 'Submissions are accepted from the AF Portal only' }, origin)
  if (!env.GITHUB_DISPATCH_TOKEN) return json(503, { ok: false, error: 'Direct sync is not configured; use the Update AF Links issue form' }, origin)

  const length = Number(request.headers.get('content-length')) || 0
  if (length > LIMITS.bodyBytes) return json(413, { ok: false, error: 'Payload too large' }, origin)
  const text = await request.text()
  if (text.length > LIMITS.bodyBytes) return json(413, { ok: false, error: 'Payload too large' }, origin)

  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    // The parser's own message quotes the body back; say what was expected instead
    return json(400, { ok: false, error: 'Body must be JSON' }, origin)
  }
  let payload
  try {
    payload = sanitize(parsed)
  } catch (e) {
    // sanitize's messages are written for the submitter
    return json(400, { ok: false, error: e.message }, origin)
  }

  const now = new Date().toISOString()
  const ipKey = `submit:ip:${await sha256(request.headers.get('cf-connecting-ip') || 'unknown')}:${now.slice(0, 13)}`
  const dayKey = `submit:day:${now.slice(0, 10)}`
  if (await atLimit(env, ipKey, LIMITS.perIpPerHour)) {
    return json(429, { ok: false, error: 'Too many submissions from this address; try again in an hour' }, origin)
  }
  if (await atLimit(env, dayKey, LIMITS.perDay)) {
    return json(429, { ok: false, error: 'Daily submission limit reached; try again tomorrow' }, origin)
  }

  const serialized = serialize(payload)
  const count = payload.pages.reduce((n, p) => n + Object.values(p.links).reduce((m, l) => m + l.length, 0), 0)
  const source = payload.pages.map(p => p.source).join(',')
  const hash = await sha256(serialized)
  const repo = env.GITHUB_REPO || DEFAULT_REPO
  const pulls = `https://github.com/${repo}/pulls`
  if (await env.LINKS.get(`submit:hash:${hash}`)) {
    return json(200, { ok: true, repeated: true, count, source, message: `Already received these exact lists a few minutes ago. Pull requests: ${pulls}` }, origin)
  }

  // The packed payload stays here for the workflow to fetch back by id:
  // workflow_dispatch inputs are capped at 64 KB, and the lists with their
  // descriptions are bigger than that. The id is unguessable; what it serves
  // is link data headed for a public repository.
  const id = crypto.randomUUID().replace(/-/g, '')
  await env.LINKS.put(`submit:payload:${id}`, await pack(serialized), { expirationTtl: DAY })

  const dispatch = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: {
      'authorization': `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
      'accept': 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'aflink-sync-worker',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ ref: env.GITHUB_REF || 'master', inputs: { payload_id: id, source, digest: hash.slice(0, 12) } }),
  })
  if (dispatch.status !== 204) {
    console.error('dispatch failed', dispatch.status, await dispatch.text())
    return json(502, { ok: false, error: `Could not start the sync (GitHub answered ${dispatch.status}); use the Update AF Links issue form` }, origin)
  }
  // The sync has started, so a failed write here must not report a failure
  const writes = await Promise.allSettled([
    env.LINKS.put(`submit:hash:${hash}`, '1', { expirationTtl: REPEAT_WINDOW }),
    bump(env, ipKey, HOUR),
    bump(env, dayKey, DAY),
  ])
  for (const w of writes) if (w.status === 'rejected') console.error('bookkeeping failed', w.reason)
  return json(200, { ok: true, count, source, message: `Received ${count} links from ${payload.pages.length} list(s).${skippedNote(payload.skipped)} A pull request will appear within a few minutes: ${pulls}` }, origin)
}
