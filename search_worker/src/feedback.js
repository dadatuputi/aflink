// What visitors send from the site: link suggestions, broken-link reports and
// search signals. A person acts on them; nothing here changes the site.
//
//   POST /feedback/suggest   a link to add, correct or remove; needs Turnstile;
//                            kept in the D1 database until handled
//   POST /feedback/comment   a thumb up or down on the site itself, which
//                            needs Turnstile; then what it is about and a
//                            note, each added to it; kept in the D1 database
//   POST /feedback/report    a listed link that does not open (the earlier look)
//   POST /feedback/signals   one summary of how a visit's searching went
//   POST /feedback/vote, GET /feedback/votes   see votes.js
//   POST /feedback/opened    see status.js
//
// Reports and signals go to Workers Analytics Engine, which deletes them after
// three months. No address, user agent or visitor id is stored.
import '../../src/includes/js/scrub.js'
import { hasContactInfo, hasEmail } from './contact-info.js'
import { netOf, vote, votes } from './votes.js'
import { opened, reported, statuses } from './status.js'

const scrub = globalThis.aflinkScrub

export const LIMITS = { body: 8 * 1024, title: 120, url: 500, note: 500, comment: 1000, page: 100, searches: 10, categories: 10 }
export const TAGS = ['dod-wide', 'guard-reserve', 'civilian', 'space-force']
const KINDS = ['add', 'correct', 'remove']
// What a comment on the site can be about
export const ABOUT = ['look', 'layout', 'search', 'links', 'speed', 'missing']
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'

// Six digits with no letter between them may be an ID, phone number or birth
// date. A publication's number, such as 36-2903, may stay.
const PUBLICATION = /(?<!\p{Nd}[^\p{L}\p{Nd},;]*)\d{2}-\d{3,4}(?![^\p{L}\p{Nd},;]*\p{Nd})/gu
const isPersonal = text => {
  text = text.normalize('NFKC')
  return hasContactInfo(text) || text.includes('@') || /\p{Nd}(?:[^\p{L}\p{Nd}]*\p{Nd}){5}/u.test(text.replace(PUBLICATION, 'x'))
}
// Addresses hold long numbers of their own, so only these two shapes count
const isPersonalAddress = url => {
  let text = url.href
  try { text = decodeURIComponent(text) } catch { /* not encoded text */ }
  return hasEmail(text) || /(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)/.test(text)
}

const address = url => url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '').toLowerCase()

class Refused extends Error {
  constructor (status, message) { super(message); this.status = status }
}

export function createFeedback (links) {
  const byId = new Map(links.map(l => [l.contentId, l]))
  const byAddress = new Map(links.map(l => [address(l.link), l]))
  const actions = {
    suggest: (body, env, request) => suggest(body, env, request, { byId, byAddress }),
    comment,
    report: (body, env, request) => report(body, env, request, byId),
    signals: (body, env, request) => signals(body, env, request, byId),
    vote: async (body, env, request) => {
      await slowDown(env.VOTE_LIMIT, request)
      const cast = await vote(body, env, { Refused, human, links: byId, net: netOf(request) })
      // A report that a link is down may start a check of it
      const link = body.kind === 'down' && body.undo !== true && byId.get(String(body.subject).slice(5))
      if (link) await reported(env, link)
      counted = null
      return cast
    },
    // On a link marked down: did it open for this visitor?
    opened: async (body, env, request) => {
      await slowDown(env.VOTE_LIMIT, request)
      const link = byId.get(body.link)
      if (!link || typeof body.yes !== 'boolean') throw new Refused(400, 'That is not on the list any more.')
      const passed = await human(body.token, env, body.pass)
      await opened(env, link, body.yes)
      counted = null
      return passed
    },
  }
  // The counts are the same for everyone, so one reading serves a minute
  let counted = null

  return async function handleFeedback (request, env, action) {
    const origin = request.headers.get('origin')
    const site = env.SITE_ORIGIN || new URL(request.url).origin
    const cors = origin === site ? { 'access-control-allow-origin': site, 'access-control-allow-headers': 'content-type', vary: 'origin' } : {}
    const answer = (status, body) => Response.json(body, { status, headers: { ...cors, 'cache-control': 'no-store' } })

    if (action === 'votes' && request.method === 'GET') {
      if (!env.DB) return answer(503, { ok: false, error: 'Not available here' })
      if (!counted || Date.now() - counted.at > 60_000) counted = { at: Date.now(), all: { ...await votes(env, byId), marked: await statuses(env) } }
      return Response.json({ ok: true, ...counted.all }, { headers: { 'cache-control': 'public, max-age=60' } })
    }
    if (!Object.hasOwn(actions, action)) return answer(404, { ok: false, error: 'Not found' })
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (request.method !== 'POST') return answer(405, { ok: false, error: 'POST only' })
    if (origin !== site) return answer(403, { ok: false, error: 'Accepted from the site only' })
    if (!env.DB || !env.SIGNALS) return answer(503, { ok: false, error: 'Not available here' })
    try {
      const text = await request.text()
      if (text.length > LIMITS.body) throw new Refused(413, 'Too long')
      let body
      try { body = JSON.parse(text) } catch { throw new Refused(400, 'Body must be JSON') }
      if (!body || typeof body !== 'object') throw new Refused(400, 'Body must be a JSON object')
      return answer(200, { ok: true, ...await actions[action](body, env, request) })
    } catch (e) {
      if (e instanceof Refused) return answer(e.status, { ok: false, error: e.message })
      throw e
    }
  }
}

const visitor = request => request.headers.get('cf-connecting-ip') || 'unknown'

async function slowDown (limiter, request) {
  if (limiter && !(await limiter.limit({ key: visitor(request) })).success) throw new Refused(429, 'Too many at once. Try again in a minute.')
}

const line = (value, name, max) => {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  if (text.length > max) throw new Refused(400, `${name} is longer than ${max} characters.`)
  return text
}

function webAddress (value) {
  const text = line(value, 'The address', LIMITS.url)
  let url
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`) } catch { throw new Refused(400, 'That address is not a web address.') }
  if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.') || url.username || url.password) throw new Refused(400, 'That address is not a web address.')
  return url
}

async function suggest (body, env, request, { byId, byAddress }) {
  await slowDown(env.SUGGEST_LIMIT, request)
  const kind = KINDS.includes(body.kind) ? body.kind : 'add'
  const title = line(body.title, 'The name', LIMITS.title)
  const note = line(body.note, 'The note', LIMITS.note)
  const tags = Array.isArray(body.tags) ? TAGS.filter(t => body.tags.includes(t)) : []
  const match = kind === 'add' ? null : byId.get(body.match)
  if (kind !== 'add' && !match) throw new Refused(400, 'That link is not on the list any more.')
  if (kind === 'add' && !title) throw new Refused(400, 'Give the link a name.')
  const url = kind === 'add' || body.url ? webAddress(body.url) : null
  if (kind === 'correct' && !title && !url && !note && !tags.length) throw new Refused(400, 'Say what should change.')
  if ([title, note].some(isPersonal)) throw new Refused(400, 'Leave out names, email addresses, and phone, ID or date numbers.')
  if (url && isPersonalAddress(url)) throw new Refused(400, 'That address holds an email address or ID number. Remove that part.')

  const listed = kind === 'add' && byAddress.get(address(url.href))
  if (listed) return { listed: listed.title, message: `Already listed as “${listed.title}”.` }

  const passed = await human(body.token, env, body.pass)

  const waiting = await env.DB.prepare("SELECT id FROM suggestions WHERE status = 'new' AND kind = ?1 AND address = ?2 AND content_id IS ?3")
    .bind(kind, url ? address(url.href) : '', match?.contentId ?? null).first()
  if (waiting && kind !== 'correct') return { message: 'Someone already sent this one. It is waiting for review.' }

  // .mil and .gov go to the normal queue; anything else gets a closer look
  const closer = !!url && !/\.(mil|gov)$/i.test(url.hostname)
  await env.DB.prepare('INSERT INTO suggestions (day, kind, content_id, title, url, address, note, tags, closer_look) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)')
    .bind(new Date().toISOString().slice(0, 10), kind, match?.contentId ?? null, title, url?.href ?? '', url ? address(url.href) : '', note, tags.join(','), closer ? 1 : 0).run()
  return { message: 'Thank you. A person reviews every suggestion before it reaches the list.', ...passed }
}

// The thumb comes first and passes the spam check. It answers with a ref, and
// each later request (the other thumb, what it is about, a note) names that
// ref to add to the same comment, on the same day.
async function comment (body, env, request) {
  await slowDown(env.VOTE_LIMIT, request)
  const day = new Date().toISOString().slice(0, 10)
  const vote = ['up', 'down'].includes(body.vote) ? body.vote : null
  const categories = Array.isArray(body.categories) ? ABOUT.filter(c => body.categories.includes(c)).join(',') : null
  const note = body.note === undefined ? null : line(body.note, 'The comment', LIMITS.comment)
  if (note && isPersonal(note)) throw new Refused(400, 'Leave out names, email addresses, and phone, ID or date numbers.')
  const message = 'Thank you. A person reads every comment.'

  if (body.ref !== undefined) {
    const ref = typeof body.ref === 'string' ? body.ref : ''
    const row = ref && await env.DB.prepare('SELECT id FROM comments WHERE ref = ?1 AND day = ?2').bind(ref, day).first()
    if (!row) throw new Refused(400, 'That comment has closed. Start again with a thumb.')
    await env.DB.prepare('UPDATE comments SET vote = coalesce(?2, vote), categories = coalesce(?3, categories), note = coalesce(?4, note) WHERE id = ?1')
      .bind(row.id, vote, categories, note).run()
    return { ref, message }
  }
  if (!vote) throw new Refused(400, 'Pick a thumb first.')
  // Only a path on this site: the form says which page it was opened from
  const page = typeof body.page === 'string' && /^\/[a-z0-9/-]*$/.test(body.page) ? body.page.slice(0, LIMITS.page) : ''
  const passed = await human(body.token, env, body.pass)
  const ref = crypto.randomUUID()
  await env.DB.prepare('INSERT INTO comments (day, page, note, net, ref, vote, categories, asked) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
    .bind(day, page, note ?? '', netOf(request), ref, vote, categories ?? '', body.asked === true ? 1 : 0).run()
  return { ref, message, ...passed }
}

// A pass is its own expiry time, signed with the spam check's secret. It says
// only that some browser passed the check in the last two hours.
const PASS_MS = 2 * 60 * 60 * 1000
async function sign (expires, env) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.TURNSTILE_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`aflink-pass:${expires}`))
  return `${expires}.${[...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('')}`
}
async function passes (pass, env) {
  if (typeof pass !== 'string' || !/^\d{13}\.[0-9a-f]{64}$/.test(pass)) return false
  const expires = Number(pass.slice(0, 13))
  if (expires < Date.now() || expires > Date.now() + PASS_MS) return false
  const good = await sign(expires, env)
  // Compared in full, so the time taken says nothing about where they differ
  let differs = 0
  for (let i = 0; i < good.length; i++) differs |= good.charCodeAt(i) ^ pass.charCodeAt(i)
  return differs === 0
}

// pass: what an earlier check answered with, where one check may cover several
// requests. Answers with a new pass when it had to ask Turnstile.
async function human (token, env, pass) {
  if (!env.TURNSTILE_SECRET) throw new Refused(503, 'Not available here')
  if (pass !== undefined) {
    if (await passes(pass, env)) return {}
    if (!token) throw new Refused(400, 'The spam check has run out. Try again.')
  }
  if (typeof token !== 'string' || !token) throw new Refused(400, 'The spam check did not finish. Try again.')
  const form = new FormData()
  form.set('secret', env.TURNSTILE_SECRET)
  form.set('response', token)
  const res = await fetch(SITEVERIFY, { method: 'POST', body: form })
  if (!res.ok) throw new Refused(502, 'The spam check is not answering. Try again in a minute.')
  if (!(await res.json()).success) throw new Refused(400, 'The spam check did not pass. Reload the page and try again.')
  return { pass: await sign(Date.now() + PASS_MS, env) }
}

async function report (body, env, request, byId) {
  await slowDown(env.REPORT_LIMIT, request)
  if (!byId.has(body.match)) throw new Refused(400, 'That link is not on the list any more.')
  record(env, 'report', [body.match])
  return {}
}

const whole = (value, max) => Number.isFinite(value) ? Math.max(0, Math.min(max, Math.round(value))) : 0

// blob1 is the kind; README.md lists the other columns. Analytics Engine thins
// out rows that share an index, even within one request, so each has its own.
const record = (env, kind, blobs, doubles = []) => env.SIGNALS.writeDataPoint({ indexes: [crypto.randomUUID()], blobs: [kind, ...blobs], doubles })

async function signals (body, env, request, byId) {
  await slowDown(env.SIGNAL_LIMIT, request)
  const searches = (Array.isArray(body.searches) ? body.searches : []).slice(0, LIMITS.searches)
    .map(s => ({ q: scrub(s?.q), n: whole(s?.n, 1000) }))
  const categories = (Array.isArray(body.categories) ? body.categories : []).slice(0, LIMITS.categories)
    .filter(c => typeof c === 'string').map(c => scrub(c)).filter(Boolean)
  const clicked = body.clicked === true
  // All in one row: Analytics Engine can sample rows, and a search says little
  // without the others in its visit
  record(env, 'visit', [categories.join(' · '), JSON.stringify(searches), clicked && byId.has(body.link) ? body.link : ''],
    [whole(body.count, 1000), clicked ? 1 : 0, clicked ? whole(body.position, 1000) : 0, clicked ? whole(body.seconds, 3600) : 0, whole(body.scrolled, 100), searches.filter(s => s.n === 0).length])
  return {}
}
