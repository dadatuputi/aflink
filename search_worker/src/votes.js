// Votes on the MCP servers at /mcp-servers, and the daily check of whether each
// hosted one answers.
//
//   POST /feedback/vote    a star, or a report that a server is not working;
//                          needs Turnstile; `undo` takes back one cast today
//   GET  /feedback/votes   every server's stars, recent reports and last check
//
// A vote is a row with a subject, a kind and a day, and nothing about who cast
// it. So the guards are Turnstile, the rate limit and a daily cap for each
// subject: they slow a ballot stuffer down, and cannot stop a patient one.
import directory from '../../src/mcp_servers.json' with { type: 'json' }

export const KINDS = ['star', 'down']
export const DAILY_CAP = 20
// A report says a server is not working now, so old ones stop counting
export const DOWN_DAYS = 7
const CHECK_AS = 'aflink-mcp-check (+https://aflink.us/mcp-servers)'
const PROTOCOL = '2025-06-18'

const SUBJECTS = new Set(directory.servers.map(server => `mcp:${server.name}`))
const day = (back = 0) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10)

export async function vote (body, env, { Refused, human }) {
  const { subject, kind } = body
  if (!SUBJECTS.has(subject)) throw new Refused(400, 'That is not on the list any more.')
  if (!KINDS.includes(kind)) throw new Refused(400, 'Not a kind of vote.')
  await human(body.token, env)
  const today = day()
  if (body.undo === true) {
    await env.DB.prepare('DELETE FROM votes WHERE id = (SELECT MAX(id) FROM votes WHERE subject = ?1 AND kind = ?2 AND day = ?3)').bind(subject, kind, today).run()
  } else {
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM votes WHERE subject = ?1 AND kind = ?2 AND day = ?3').bind(subject, kind, today).first()
    if (n >= DAILY_CAP) throw new Refused(429, 'That one has taken all the votes it can today. Try tomorrow.')
    await env.DB.prepare('INSERT INTO votes (subject, kind, day) VALUES (?1, ?2, ?3)').bind(subject, kind, today).run()
  }
  return { count: await count(env, subject, kind) }
}

const since = kind => kind === 'down' ? day(DOWN_DAYS - 1) : ''
const count = async (env, subject, kind) =>
  (await env.DB.prepare('SELECT COUNT(*) AS n FROM votes WHERE subject = ?1 AND kind = ?2 AND day >= ?3').bind(subject, kind, since(kind)).first()).n

export async function votes (env) {
  const servers = {}
  const of = name => (servers[name] ??= { star: 0, down: 0 })
  for (const kind of KINDS) {
    const { results } = await env.DB.prepare('SELECT subject, COUNT(*) AS n FROM votes WHERE kind = ?1 AND day >= ?2 GROUP BY subject').bind(kind, since(kind)).all()
    for (const row of results) if (SUBJECTS.has(row.subject)) of(row.subject.slice(4))[kind] = row.n
  }
  const { results } = await env.DB.prepare('SELECT server, day, ok, tools, detail FROM mcp_checks').all()
  for (const row of results) if (SUBJECTS.has(`mcp:${row.server}`)) of(row.server).check = { day: row.day, ok: !!row.ok, tools: row.tools, signIn: row.detail === '401' }
  return { servers }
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
