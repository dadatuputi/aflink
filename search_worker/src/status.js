// Whether a link seems to be down. Visitors' reports never mark a link by
// themselves: they start a check, and only repeated failed checks do.
//
//   GET  /feedback/votes    also answers `marked`: each marked link's state
//                           (down, or reported) and since when
//   POST /feedback/opened   a visitor tried a marked link: `yes` true or false
//
// A link we can check is one outside .mil-only that has answered a check
// before. One we cannot check (.mil only, or a site we have never reached) gets
// the softer "reported" mark from visitors alone, and that mark runs out.
//
// One timer, every few minutes, does whatever is due: the checks of links in
// doubt or down, a slow walk over every public link, and the daily look at
// the MCP servers. Design: https://claude.ai/artifact/H5BgpDeL3rxEkaPa2QTUm6
import analytics from '../../src/analytics.json' with { type: 'json' }
import { checkServers, day } from './votes.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const CHECK_AS = 'aflink-link-check (+https://aflink.us)'

// Tuned in wrangler.beta.jsonc, under "vars"
const DEFAULTS = {
  DOWN_REPORT_SHARE: 0.03,   // of a link's average daily opens: the reports in a day that start a check
  DOWN_REPORTS_MAX: 5,       // and never more than this
  DOWN_CHECKS_TO_MARK: 3,    // failed checks in a row before a link is marked down
  CHECK_MINUTES: 5,          // between those checks
  UP_CHECKS_TO_CLEAR: 2,     // good checks in a row before the mark clears
  RECHECK_MINUTES: 30,       // between checks of a link marked down
  REST_HOURS: 6,             // after a check finds a link up, reports start no new one
  REPORTED_DOWN: 8,          // reports in a day that mark a link we cannot check
  REPORTED_HOURS: 24,        // how long that mark lasts after the last report
  OPENED_TO_CLEAR: 2,        // visitors saying it opened who clear that mark
  WALK_LINKS: 4,             // public links checked on each beat, to know which answer us
}
export const settings = env => Object.fromEntries(Object.entries(DEFAULTS).map(([name, value]) =>
  [name, Number.isFinite(Number(env[name])) && env[name] !== '' && env[name] != null ? Number(env[name]) : value]))

// Opens a day, from the last Analytics pull; it keeps only the busiest links,
// and every other link is opened too rarely to need more than one report
const OPENS = new Map((analytics.ranges?.['30']?.topLinks || []).map(link => [link.title, link.clicks / 30]))
export const reportsNeeded = (link, s) => Math.min(s.DOWN_REPORTS_MAX, Math.max(1, Math.round(s.DOWN_REPORT_SHARE * (OPENS.get(link.title) || 0))))

// Whether a site is there, the way a port scanner asks: any answer below 500
// is up, even a refusal or a missing page. With no answer at all, a server
// that still takes a connection is up too (many .mil sites ask for a CAC
// before they say anything). down: its server failed, or nothing is there.
export async function probe (url, tcp = connects) {
  try {
    const res = await fetch(url, { headers: { 'user-agent': CHECK_AS }, redirect: 'follow', signal: AbortSignal.timeout(15_000) })
    await res.body?.cancel()
    return res.status >= 500 ? 'down' : 'up'
  } catch {
    const { hostname, port, protocol } = new URL(url)
    return await tcp(hostname, Number(port) || (protocol === 'http:' ? 80 : 443)) ? 'up' : 'down'
  }
}

// True if the port takes a connection within eight seconds
async function connects (hostname, port) {
  let socket
  try {
    const { connect } = await import('cloudflare:sockets')
    socket = connect({ hostname, port })
    await Promise.race([socket.opened, new Promise((resolve, reject) => setTimeout(reject, 8_000))])
    return true
  } catch {
    return false
  } finally {
    socket?.close().catch(() => {})
  }
}

const fenced = link => !!link.milOnly
const row = (env, id) => env.DB.prepare('SELECT * FROM link_status WHERE link = ?1').bind(id).first()
const save = (env, id, values) => {
  const names = Object.keys(values)
  return env.DB.prepare(`INSERT INTO link_status (link, ${names.join(', ')}) VALUES (?1, ${names.map((_, i) => `?${i + 2}`).join(', ')}) ` +
    `ON CONFLICT (link) DO UPDATE SET ${names.map(name => `${name} = excluded.${name}`).join(', ')}`).bind(id, ...Object.values(values)).run()
}
const UP = { state: 'up', since: 0, fails: 0, oks: 0, opened: 0, due: 0 }

// A "down" report came in for a link
export async function reported (env, link, now = Date.now()) {
  const s = settings(env)
  const id = link.contentId
  const at = await row(env, id)
  // Votes keep the day, not the hour: today's and yesterday's stand for a day
  const reports = sql => env.DB.prepare(`SELECT COUNT(*) AS n FROM votes WHERE subject = ?1 AND kind = 'down' AND day >= ?2${sql}`).bind(`link:${id}`, day(1)).first()
  if (at?.state === 'reported') return save(env, id, { due: now + s.REPORTED_HOURS * HOUR })
  if (at && at.state !== 'up') return
  if (fenced(link) || at?.seen === -1) {
    // Only people on a government network can say that a .mil-only site is down
    const { n } = await reports(fenced(link) ? " AND (place = 'gov' OR net = 'mil')" : '')
    if (n >= s.REPORTED_DOWN) await save(env, id, { ...UP, state: 'reported', since: now, due: now + s.REPORTED_HOURS * HOUR })
  } else if (!(at?.rest > now) && (await reports('')).n >= reportsNeeded(link, s)) {
    await save(env, id, { state: 'checking', fails: 0, due: now })
  }
}

// A visitor tried a marked link and says whether it opened
export async function opened (env, link, yes, now = Date.now()) {
  const s = settings(env)
  const at = await row(env, link.contentId)
  if (at?.state === 'down' && yes) await save(env, link.contentId, { due: now })
  if (at?.state !== 'reported') return
  if (!yes) await save(env, link.contentId, { due: now + s.REPORTED_HOURS * HOUR })
  else if (at.opened + 1 >= s.OPENED_TO_CLEAR) await save(env, link.contentId, UP)
  else await save(env, link.contentId, { opened: at.opened + 1 })
}

// The marks the page shows
export async function statuses (env) {
  const { results } = await env.DB.prepare("SELECT link, state, since FROM link_status WHERE state IN ('down', 'reported')").all()
  return Object.fromEntries(results.map(r => [r.link, { state: r.state, since: r.since }]))
}

// One link's due check, and what it does to the link's state
async function check (env, link, at, s, now, look) {
  const id = link.contentId
  if (at.state === 'reported') return save(env, id, UP)
  const answer = await look(link.link)
  if (at.state === 'checking') {
    if (answer === 'up') return save(env, id, { ...UP, seen: now, rest: now + s.REST_HOURS * HOUR })
    // A site that has never answered us cannot be told from one that is down.
    // seen -1: reports alone decide from here on
    if (answer === 'unknown' || !(at.seen > 0)) return save(env, id, { ...UP, seen: at.seen > 0 ? at.seen : -1 })
    const fails = at.fails + 1
    return fails >= s.DOWN_CHECKS_TO_MARK
      ? save(env, id, { state: 'down', since: at.since || now, fails, oks: 0, due: now + s.RECHECK_MINUTES * MINUTE })
      : save(env, id, { since: at.since || now, fails, due: now + s.CHECK_MINUTES * MINUTE })
  }
  if (answer !== 'up') return save(env, id, { oks: 0, due: now + s.RECHECK_MINUTES * MINUTE })
  return at.oks + 1 >= s.UP_CHECKS_TO_CLEAR
    ? save(env, id, { ...UP, seen: now })
    : save(env, id, { oks: at.oks + 1, due: now + s.CHECK_MINUTES * MINUTE })
}

const remembered = async (env, name) => (await env.DB.prepare('SELECT value FROM heartbeat WHERE name = ?1').bind(name).first())?.value
const remember = (env, name, value) => env.DB.prepare('INSERT INTO heartbeat (name, value) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET value = excluded.value').bind(name, String(value)).run()

// One beat. links: the served links. look, servers: stand-ins for tests.
export async function heartbeat (env, links, { now = Date.now(), look = probe, servers = checkServers } = {}) {
  const s = settings(env)
  const byId = new Map(links.map(link => [link.contentId, link]))
  // Once a day, after 09:40 UTC, a beat goes to the servers on /mcp-servers instead
  const today = new Date(now).toISOString().slice(0, 10)
  if (new Date(now).toISOString().slice(11, 16) >= '09:40' && await remembered(env, 'servers') !== today) {
    await remember(env, 'servers', today)
    return servers(env)
  }
  const { results: due } = await env.DB.prepare("SELECT * FROM link_status WHERE state != 'up' AND due <= ?1 ORDER BY due LIMIT 8").bind(now).all()
  await Promise.all(due.map(at => byId.has(at.link) ? check(env, byId.get(at.link), at, s, now, look) : save(env, at.link, UP)))

  // The walk: a few public links a beat, so that a failure can be believed
  // later, and so that an outage nobody reports is still found
  const open = links.filter(link => !fenced(link))
  const from = Number(await remembered(env, 'walk')) || 0
  const walked = open.length ? Array.from({ length: Math.min(s.WALK_LINKS, open.length) }, (_, i) => open[(from + i) % open.length]) : []
  await Promise.all(walked.map(async link => {
    const at = await row(env, link.contentId)
    if (at && at.state !== 'up') return
    const answer = await look(link.link)
    if (answer === 'up') await save(env, link.contentId, { seen: now })
    else if (answer === 'unknown' && !(at?.seen > 0)) await save(env, link.contentId, { seen: -1 })
    else if (answer === 'down' && at?.seen > 0 && !(at.rest > now)) await save(env, link.contentId, { state: 'checking', since: now, fails: 1, due: now + s.CHECK_MINUTES * MINUTE })
  }))
  if (open.length) await remember(env, 'walk', (from + walked.length) % open.length)
}
