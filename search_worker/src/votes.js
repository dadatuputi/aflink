// Votes on the MCP servers at /mcp-servers and on the links, and the daily
// check of whether each hosted server answers.
//
//   POST /feedback/vote    a star or a report for a server (mcp:<name>), or
//                          how a link went (link:<contentId>); needs
//                          Turnstile; `undo` takes back one cast today
//   GET  /feedback/votes   every server's stars, recent reports and last
//                          check, and each link's recent reports
//
// A vote is a row with a subject, a kind and a day, and nothing about who cast
// it. So the guards are Turnstile, the rate limit and a daily cap for each
// subject: they slow a ballot stuffer down, and cannot stop a patient one.
import directory from '../../src/mcp_servers.json' with { type: 'json' }

// A link: it opened away from a government network, opens only on one, is
// down, refused the CAC, or its page has moved
export const KINDS = { mcp: ['star', 'down'], link: ['home', 'mil', 'down', 'cac', 'moved'] }
export const DAILY_CAP = 20
// A report says how a thing is now, so old ones stop counting. A star lasts.
export const DAYS = { down: 7, cac: 7, moved: 30, home: 365, mil: 365 }
// Where the visitor says they were when a link did not work
export const PLACES = ['gov', 'home']

// The kind of network a request came over, from the name of the network that
// owns its address: the DoD's own, a cloud browser the DoD puts between its
// computers and the internet (Menlo Security), or any other. The address is
// not read here and never stored.
const DOD = /\b(dod network information center|dnic|defense information systems|usaisc|navy network information center|air force systems networking)\b/i
export const netOf = request => {
  const owner = request.cf?.asOrganization || ''
  return DOD.test(owner) ? 'mil' : /menlo security/i.test(owner) ? 'isolated' : 'other'
}
const CHECK_AS = 'aflink-mcp-check (+https://aflink.us/mcp-servers)'
const PROTOCOL = '2025-06-18'

const SUBJECTS = new Set(directory.servers.map(server => `mcp:${server.name}`))
export const day = (back = 0) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10)
// The kinds a subject takes, or nothing if it is not listed. links: by content id.
const kindsOf = (subject, links) => typeof subject !== 'string' ? null
  : SUBJECTS.has(subject) ? KINDS.mcp
    : subject.startsWith('link:') && links.has(subject.slice(5)) ? KINDS.link : null

export async function vote (body, env, { Refused, human, links, net = '' }) {
  const { subject, kind } = body
  const kinds = kindsOf(subject, links)
  if (!kinds) throw new Refused(400, 'That is not on the list any more.')
  if (!kinds.includes(kind)) throw new Refused(400, 'Not a kind of vote.')
  // One spam check covers a visit's votes: the first answers with a pass
  const passed = await human(body.token, env, body.pass)
  const today = day()
  if (body.undo === true) {
    await env.DB.prepare('DELETE FROM votes WHERE id = (SELECT MAX(id) FROM votes WHERE subject = ?1 AND kind = ?2 AND day = ?3)').bind(subject, kind, today).run()
  } else {
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM votes WHERE subject = ?1 AND kind = ?2 AND day = ?3').bind(subject, kind, today).first()
    if (n >= DAILY_CAP) throw new Refused(429, 'That one has taken all the votes it can today. Try tomorrow.')
    const about = kinds === KINDS.link
    await env.DB.prepare('INSERT INTO votes (subject, kind, day, place, net) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(subject, kind, today, about && PLACES.includes(body.place) ? body.place : '', about ? net : '').run()
  }
  return { count: await count(env, subject, kind), ...passed }
}

const since = kind => DAYS[kind] ? day(DAYS[kind] - 1) : ''
const count = async (env, subject, kind) =>
  (await env.DB.prepare('SELECT COUNT(*) AS n FROM votes WHERE subject = ?1 AND kind = ?2 AND day >= ?3').bind(subject, kind, since(kind)).first()).n

export async function votes (env, links) {
  const servers = {}
  const reports = {}
  const of = name => (servers[name] ??= { star: 0, down: 0 })
  for (const kind of new Set([...KINDS.mcp, ...KINDS.link])) {
    const { results } = await env.DB.prepare('SELECT subject, COUNT(*) AS n FROM votes WHERE kind = ?1 AND day >= ?2 GROUP BY subject').bind(kind, since(kind)).all()
    for (const row of results) {
      const kinds = kindsOf(row.subject, links)
      if (!kinds?.includes(kind)) continue
      if (kinds === KINDS.mcp) of(row.subject.slice(4))[kind] = row.n
      else (reports[row.subject.slice(5)] ??= {})[kind] = row.n
    }
  }
  // Where each "down" came from, for those who said
  const from = await env.DB.prepare("SELECT subject, place, COUNT(*) AS n FROM votes WHERE kind = 'down' AND place != '' AND day >= ?1 GROUP BY subject, place").bind(since('down')).all()
  for (const row of from.results) {
    const report = reports[row.subject.slice(5)]
    if (report && PLACES.includes(row.place)) (report.from ??= {})[row.place] = row.n
  }
  const { results } = await env.DB.prepare('SELECT server, day, ok, tools, detail FROM mcp_checks').all()
  for (const row of results) if (SUBJECTS.has(`mcp:${row.server}`)) of(row.server).check = { day: row.day, ok: !!row.ok, tools: row.tools, signIn: row.detail === '401' }
  return { servers, links: reports }
}

// The reply to one request: JSON, or the first matching message of a stream
async function reply (res, id) {
  if (!(res.headers.get('content-type') || '').includes('text/event-stream')) return res.json()
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      text += value ?? ''
      for (const line of text.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue
        let message
        try { message = JSON.parse(line.slice(5)) } catch { continue }
        if (message?.id === id) return message
      }
      if (done || text.length > 512 * 1024) throw new Error('no reply')
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}

// Asks a server to start a session and list its tools, as an assistant would
export async function checkServer (endpoint) {
  const ask = async (id, method, params, more = {}) => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'user-agent': CHECK_AS, ...more },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) { await res.body?.cancel(); throw new Error(String(res.status)) }
    return { message: await reply(res, id), session: res.headers.get('mcp-session-id') }
  }
  try {
    const started = await ask(1, 'initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'aflink-mcp-check', version: '1' } })
    const version = started.message?.result?.protocolVersion
    if (typeof version !== 'string') throw new Error('no session')
    const listed = await ask(2, 'tools/list', {}, { 'mcp-protocol-version': version, ...(started.session ? { 'mcp-session-id': started.session } : {}) })
    const tools = listed.message?.result?.tools
    if (!Array.isArray(tools)) throw new Error('no tools')
    return { ok: 1, tools: tools.length, detail: '' }
  } catch (e) {
    return { ok: 0, tools: 0, detail: String(e.name === 'Error' ? e.message : e.name).slice(0, 40) }
  }
}

export async function checkServers (env, check = checkServer) {
  const today = day()
  await Promise.all(directory.servers.filter(server => server.endpoint).map(async server => {
    const { ok, tools, detail } = await check(server.endpoint)
    await env.DB.prepare('INSERT INTO mcp_checks (server, day, ok, tools, detail) VALUES (?1, ?2, ?3, ?4, ?5) ' +
      'ON CONFLICT (server) DO UPDATE SET day = excluded.day, ok = excluded.ok, tools = excluded.tools, detail = excluded.detail')
      .bind(server.name, today, ok, tools, detail).run()
  }))
}
