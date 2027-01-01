// What the site sends to the worker, against the real SQL in an in-memory
// database. No network: Turnstile's answer is a stand-in.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { createFeedback, LIMITS } from '../search_worker/src/feedback.js'
import { checkServer, checkServers, DAILY_CAP, DAYS } from '../search_worker/src/votes.js'
import { heartbeat, probe, reportsNeeded, settings } from '../search_worker/src/status.js'

const SITE = 'https://beta.example'
const LINKS = [
  { contentId: 'pay', title: 'myPay', link: 'https://mypay.dfas.mil/' },
  { contentId: 'rare', title: 'A Rarely Opened Site', link: 'https://rare.example/' },
  { contentId: 'fenced', title: 'A Fenced Site', link: 'https://fenced.example.mil/', milOnly: true },
]

// D1's interface over node:sqlite
function database () {
  const db = new DatabaseSync(':memory:')
  for (const file of ['0001_suggestions.sql', '0002_votes.sql', '0003_vote_place.sql', '0004_comments.sql', '0005_comment_thumbs.sql', '0006_link_status.sql', '0007_comments_new.sql', '0008_comment_asked.sql']) db.exec(fs.readFileSync(new URL(`../search_worker/migrations/${file}`, import.meta.url), 'utf8'))
  const prepare = (sql, args = []) => ({
    bind: (...values) => prepare(sql, values),
    run: async () => db.prepare(sql).run(...args),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
  })
  return { prepare, all: sql => db.prepare(sql).all().map(r => ({ ...r })) }
}

function site ({ human = true, ...env } = {}) {
  const handle = createFeedback(LINKS)
  const DB = database()
  const points = []
  const indexes = new Set()
  const SIGNALS = { writeDataPoint: p => { assert.ok(!indexes.has(p.indexes[0])); indexes.add(p.indexes[0]); points.push([...p.blobs, ...p.doubles]) } }
  globalThis.fetch = async () => Response.json({ success: human })
  const send = async (action, body, { origin = SITE, ip = '192.0.2.1', owner } = {}) => {
    const res = await handle(Object.assign(new Request(`${SITE}/feedback/${action}`, {
      method: 'POST', headers: { origin, 'cf-connecting-ip': ip }, body: typeof body === 'string' ? body : JSON.stringify(body),
    }), { cf: { asOrganization: owner } }), { DB, SIGNALS, TURNSTILE_SECRET: 'x', ...env }, action)
    return { status: res.status, ...await res.json() }
  }
  const get = async action => {
    const res = await handle(new Request(`${SITE}/feedback/${action}`), { DB, SIGNALS, ...env }, action)
    return { status: res.status, ...await res.json() }
  }
  return { DB, points, send, get }
}
const ADD = { kind: 'add', title: 'New Site', url: 'new.af.mil', tags: ['dod-wide', 'made-up'], token: 't' }

test('a suggestion waits for review with its known tags', async () => {
  const { DB, send } = site()
  assert.equal((await send('suggest', ADD)).status, 200)
  const [row] = DB.all('SELECT * FROM suggestions')
  assert.deepEqual([row.kind, row.url, row.tags, row.status, row.closer_look], ['add', 'https://new.af.mil/', 'dod-wide', 'new', 0])
  assert.match((await send('suggest', ADD)).message, /already sent/)
  assert.equal(DB.all('SELECT * FROM suggestions').length, 1)
})

test('a site outside .mil and .gov is marked for a closer look', async () => {
  const { DB, send } = site()
  await send('suggest', { ...ADD, url: 'https://new.af.mil.example.com/' })
  assert.equal(DB.all('SELECT * FROM suggestions')[0].closer_look, 1)
})

test('a listed link is named instead of stored', async () => {
  const { DB, send } = site()
  assert.equal((await send('suggest', { ...ADD, url: 'http://www.mypay.dfas.mil' })).listed, 'myPay')
  assert.deepEqual(DB.all('SELECT * FROM suggestions'), [])
})

test('refuses what it should', async () => {
  const { DB, send } = site()
  const status = async (...args) => (await send(...args)).status
  assert.equal(await status('suggest', ADD, { origin: 'https://evil.example' }), 403)
  assert.equal(await status('nothing', ADD), 404)
  assert.equal(await status('suggest', 'not json'), 400)
  assert.equal(await status('suggest', 'null'), 400)
  assert.equal(await status('suggest', 'x'.repeat(LIMITS.body + 1)), 413)
  for (const change of [{ title: '' }, { url: 'javascript:alert(1)' }, { url: 'https://user:pw@new.af.mil' }, { title: 'x'.repeat(200) },
    { note: 'write to someone@example.com' }, { token: '' }, { kind: 'remove', match: 'gone' }, { kind: 'correct', match: 'pay', title: '', url: '', tags: [] }]) {
    assert.equal(await status('suggest', { ...ADD, ...change }), 400, JSON.stringify(change))
  }
  assert.equal(await status('report', { match: 'gone' }), 400)
  assert.deepEqual(DB.all('SELECT * FROM suggestions'), [])
})

test('a suggestion with personal details is refused, one with a publication number is not', async () => {
  const { DB, send } = site()
  for (const change of [{ note: 'my SSN is 123-45-6789' }, { note: 'DoD ID 1234567890' }, { note: 'ring 555–010–0199' }, { note: 'born 01/02/1990' },
    { title: 'me＠example.com' }, { note: '36-2903 4567' }, { url: 'https://new.af.mil/?user=jane.doe%40example.com' }, { url: 'https://new.af.mil/123-45-6789' }]) {
    assert.equal((await send('suggest', { ...ADD, ...change })).status, 400, JSON.stringify(change))
  }
  assert.deepEqual(DB.all('SELECT * FROM suggestions'), [])
  assert.equal((await send('suggest', { ...ADD, url: 'new.af.mil:8443/Article/871839123', note: 'See AFI 36-2903, 36-2406 and Form 1206' })).status, 200)
  assert.equal(DB.all('SELECT * FROM suggestions')[0].url, 'https://new.af.mil:8443/Article/871839123')
})

test('a failed spam check stores nothing', async () => {
  const { DB, send } = site({ human: false })
  assert.equal((await send('suggest', ADD)).status, 400)
  assert.deepEqual(DB.all('SELECT * FROM suggestions'), [])
})

test('the rate limiter stops a burst', async () => {
  const { send } = site({ REPORT_LIMIT: { limit: async () => ({ success: false }) } })
  assert.equal((await send('report', { match: 'pay' })).status, 429)
})

test('a report names the link', async () => {
  const { points, send } = site()
  assert.equal((await send('report', { match: 'pay' })).status, 200)
  assert.deepEqual(points, [['report', 'pay']])
})

test('signals keep scrubbed searches and nothing about the visitor', async () => {
  const { points, send } = site()
  await send('signals', {
    count: 3, clicked: true, position: 2, seconds: 9, scrolled: 400, categories: ['PERSONNEL', 7], link: 'pay',
    searches: [{ q: 'PT  Test', n: 0 }, { q: 'someone@example.com', n: 0 }, { q: '123-45-6789', n: 4 }], extra: 'dropped',
  })
  assert.deepEqual(points, [['visit', 'personnel', '[{"q":"pt test","n":0},{"q":null,"n":0},{"q":null,"n":4}]', 'pay', 3, 1, 2, 9, 100, 2]])
  // The link clicked is named only if it is listed, and only with a click
  await send('signals', { count: 1, clicked: true, link: 'made up' })
  await send('signals', { count: 1, link: 'pay' })
  assert.deepEqual(points.slice(1).map(p => p[3]), ['', ''])
})

test('the site worker, which has no storage, says so', async () => {
  const { send } = site({ DB: undefined })
  assert.equal((await send('report', { match: 'pay' })).status, 503)
})

test('scrub cuts long searches and drops personal ones', () => {
  assert.equal(globalThis.aflinkScrub('  LES  statement '), 'les statement')
  assert.equal(globalThis.aflinkScrub('a'.repeat(60)).length, 40)
  for (const text of ['555 010 0199', '(555) 010-0199', '1.2.3.4.5.6', '123/45/6789', '123–45–6789', '123_45_6789', '01/02/1990', '１２３４５６', 'me@mail.mil', 'me＠mail.mil', '', null]) assert.equal(globalThis.aflinkScrub(text), null)
  assert.equal(globalThis.aflinkScrub('af form 1206'), 'af form 1206')
})

const STAR = { subject: 'mcp:aflink', kind: 'star', token: 't' }

test('a vote answers with a pass that stands in for the spam check for two hours', async () => {
  const first = await site().send('vote', STAR)
  assert.match(first.pass, /^\d{13}\.[0-9a-f]{64}$/)
  // Turnstile now says no, and is not asked
  const { send } = site({ human: false })
  const next = await send('vote', { subject: 'mcp:aflink', kind: 'down', pass: first.pass })
  assert.deepEqual([next.count, next.pass], [1, undefined])
  const late = `${Date.now() - 1000}.${first.pass.slice(14)}`
  const long = `${Date.now() + 3 * 60 * 60 * 1000}.${first.pass.slice(14)}`
  for (const pass of [late, long, first.pass.replace(/.$/, c => c === '0' ? '1' : '0'), '', 7]) {
    assert.equal((await send('vote', { subject: 'mcp:aflink', kind: 'down', pass })).status, 400)
  }
  // A thumb on the site takes the pass too, and a refused one stores nothing
  const thumbs = site({ human: false })
  assert.equal((await thumbs.send('comment', { vote: 'up', page: '/', pass: first.pass })).status, 200)
  assert.equal((await thumbs.send('comment', { vote: 'up', page: '/', pass: late })).status, 400)
  assert.equal(thumbs.DB.all('SELECT vote FROM comments').length, 1)
  // So does a new address for a page that moved
  assert.equal((await thumbs.send('suggest', { kind: 'correct', match: 'pay', url: 'https://mypay.example.mil/new', note: 'Page moved', pass: first.pass })).status, 200)
  assert.deepEqual(thumbs.DB.all('SELECT kind, content_id, url, note FROM suggestions'), [{ kind: 'correct', content_id: 'pay', url: 'https://mypay.example.mil/new', note: 'Page moved' }])
  // A pass signed with another secret is no pass
  assert.equal((await site({ human: false, TURNSTILE_SECRET: 'y' }).send('vote', { subject: 'mcp:aflink', kind: 'down', pass: first.pass })).status, 400)
})

test('a star counts, can be taken back, and needs a listed server and the spam check', async () => {
  const { DB, send, get } = site()
  assert.deepEqual([(await send('vote', STAR)).count, (await send('vote', STAR)).count], [1, 2])
  assert.equal((await send('vote', { ...STAR, undo: true })).count, 1)
  assert.equal((await send('vote', { ...STAR, kind: 'down' })).count, 1)
  assert.deepEqual((await get('votes')).servers.aflink, { star: 1, down: 1 })
  assert.equal((await send('vote', { ...STAR, subject: 'mcp:Made up' })).status, 400)
  assert.equal((await send('vote', { ...STAR, kind: 'boo' })).status, 400)
  assert.equal((await send('vote', { ...STAR, token: '' })).status, 400)
  assert.equal((await site({ human: false }).send('vote', STAR)).status, 400)
  assert.deepEqual(Object.keys(DB.all('SELECT * FROM votes')[0]).sort(), ['day', 'id', 'kind', 'net', 'place', 'subject'])
  assert.deepEqual(DB.all('SELECT DISTINCT place, net FROM votes'), [{ place: '', net: '' }])
})

test('a server takes only so many votes a day, and old reports stop counting', async () => {
  const { DB, send, get } = site()
  for (let i = 0; i < DAILY_CAP; i++) await send('vote', STAR)
  assert.equal((await send('vote', STAR)).status, 429)
  const old = new Date(Date.now() - DAYS.down * 864e5).toISOString().slice(0, 10)
  await DB.prepare("INSERT INTO votes (subject, kind, day) VALUES ('mcp:aflink', 'down', ?1), ('mcp:aflink', 'star', ?1)").bind(old).run()
  assert.deepEqual((await get('votes')).servers.aflink, { star: DAILY_CAP + 1, down: 0 })
  // Only a vote cast today can be taken back
  await DB.prepare("DELETE FROM votes WHERE day <> ?1").bind(old).run()
  assert.equal((await send('vote', { ...STAR, undo: true })).count, 1)
})

test('a link takes reports of how it went, and each kind counts for its own time', async () => {
  const { DB, send, get } = site()
  const went = kind => send('vote', { subject: 'link:pay', kind, token: 't' })
  assert.deepEqual([(await went('home')).count, (await went('down')).count, (await went('down')).count], [1, 1, 2])
  assert.equal((await went('star')).status, 400)
  assert.equal((await send('vote', { subject: 'link:gone', kind: 'down', token: 't' })).status, 400)
  assert.equal((await send('vote', { subject: 'mcp:aflink', kind: 'home', token: 't' })).status, 400)
  const ago = days => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10)
  await DB.prepare("INSERT INTO votes (subject, kind, day) VALUES ('link:pay', 'down', ?1), ('link:pay', 'mil', ?1), ('link:gone', 'down', ?2)").bind(ago(DAYS.down), ago(0)).run()
  await went('moved')
  assert.deepEqual(await get('votes'), { status: 200, ok: true, servers: {}, links: { pay: { home: 1, mil: 1, down: 2, moved: 1 } }, marked: {} })
})

test('a report on a link keeps where it came from, and never the address', async () => {
  const { DB, send, get } = site()
  const down = (place, owner) => send('vote', { subject: 'link:pay', kind: 'down', place, token: 't' }, { owner, ip: '203.0.113.7' })
  await down('home', 'Comcast Cable')
  await down('gov', 'DoD Network Information Center')
  await down('gov', 'Menlo Security, Inc.')
  await down('the moon')
  const rows = DB.all('SELECT * FROM votes ORDER BY id')
  assert.deepEqual(rows.map(r => [r.place, r.net]), [['home', 'other'], ['gov', 'mil'], ['gov', 'isolated'], ['', 'other']])
  assert.ok(!JSON.stringify(rows).includes('203.0.113.7'))
  // The counts say where "down" was seen from
  assert.deepEqual((await get('votes')).links.pay, { down: 4, from: { gov: 2, home: 1 } })
})

test('votes are refused past the rate limit', async () => {
  const { send } = site({ VOTE_LIMIT: { limit: async () => ({ success: false }) } })
  assert.equal((await send('vote', STAR)).status, 429)
})

test('the daily check records which servers list their tools', async () => {
  const { DB, get } = site()
  const answers = endpoint => endpoint.includes('aflink') ? { ok: 1, tools: 2, detail: '' } : { ok: 0, tools: 0, detail: endpoint.includes('veteranhq') ? '401' : 'TimeoutError' }
  await checkServers({ DB }, async endpoint => answers(endpoint))
  await checkServers({ DB }, async endpoint => answers(endpoint))
  const { servers } = await get('votes')
  const day = new Date().toISOString().slice(0, 10)
  assert.deepEqual(servers.aflink.check, { day, ok: true, tools: 2, signIn: false })
  assert.deepEqual(servers['VA disability benefits'].check, { day, ok: false, tools: 0, signIn: true })
  assert.equal(servers['Military pay'], undefined)
})

test('a server is asked to start a session, then for its tools, as JSON or a stream', async () => {
  const sent = []
  const stream = body => new Response(`event: message\ndata: ${JSON.stringify(body)}\n\n`, { headers: { 'content-type': 'text/event-stream', 'mcp-session-id': 's1' } })
  globalThis.fetch = async (url, { headers, body }) => {
    const { id, method } = JSON.parse(body)
    sent.push([method, headers['mcp-session-id'], headers['mcp-protocol-version']])
    return method === 'initialize' ? stream({ jsonrpc: '2.0', id, result: { protocolVersion: '2025-03-26' } }) : Response.json({ jsonrpc: '2.0', id, result: { tools: [{}, {}, {}] } })
  }
  assert.deepEqual(await checkServer('https://mcp.example/mcp'), { ok: 1, tools: 3, detail: '' })
  assert.deepEqual(sent, [['initialize', undefined, undefined], ['tools/list', 's1', '2025-03-26']])
  globalThis.fetch = async () => new Response('', { status: 401 })
  assert.deepEqual(await checkServer('https://mcp.example/mcp'), { ok: 0, tools: 0, detail: '401' })
  globalThis.fetch = async () => { throw new DOMException('late', 'TimeoutError') }
  assert.equal((await checkServer('https://mcp.example/mcp')).detail, 'TimeoutError')
})

test('a comment says whether the homepage asked for it', async () => {
  const { send, DB } = site()
  assert.equal((await send('comment', { vote: 'up', page: '/', token: 't', asked: true })).status, 200)
  assert.equal((await send('comment', { vote: 'up', page: '/', token: 't' })).status, 200)
  assert.equal((await send('comment', { vote: 'up', page: '/', token: 't', asked: 'yes' })).status, 200)
  assert.deepEqual(DB.all('SELECT asked FROM comments ORDER BY id').map(row => row.asked), [1, 0, 0])
})

test('a thumb starts a comment, and what it is about and a note add to it', async () => {
  const { DB, send } = site()
  const first = await send('comment', { vote: 'down', page: '/changes/', token: 't' }, { owner: 'DoD Network Information Center' })
  assert.equal(first.status, 200)
  const row = () => DB.all('SELECT day, page, note, net, vote, categories FROM comments')
  assert.deepEqual(row(), [{ day: new Date().toISOString().slice(0, 10), page: '/changes/', note: '', net: 'mil', vote: 'down', categories: '' }])
  // Each later request names the comment and needs no spam check
  assert.equal((await send('comment', { ref: first.ref, categories: ['layout', 'made-up', 'look'] })).status, 200)
  assert.equal((await send('comment', { ref: first.ref, note: ' Dark mode is\nhard to read. ' })).status, 200)
  assert.equal((await send('comment', { ref: first.ref, vote: 'up' })).status, 200)
  assert.deepEqual(row().map(r => [r.vote, r.categories, r.note]), [['up', 'look,layout', 'Dark mode is hard to read.']])
  assert.equal((await send('comment', { ref: first.ref, categories: [] })).status, 200)
  assert.equal(row()[0].categories, '')
  for (const body of [{ note: 'Good', token: 't' }, { vote: 'up' }, { vote: 'sideways', token: 't' }, { ref: 'made-up', note: 'Good' }, { ref: '', vote: 'up', token: 't' },
    { ref: first.ref, note: 'x'.repeat(1001) }, { ref: first.ref, note: 'Call me on 555-867-5309' }, { ref: first.ref, note: 'write to someone@example.com' }]) {
    assert.equal((await send('comment', body)).status, 400, JSON.stringify(body).slice(0, 40))
  }
  assert.equal(row().length, 1)
  assert.equal(row()[0].note, 'Dark mode is hard to read.')
  // Yesterday's comment has closed
  DB.all("SELECT 1"); await DB.prepare("UPDATE comments SET day = '2026-01-01'").run()
  assert.equal((await send('comment', { ref: first.ref, note: 'More' })).status, 400)
  assert.doesNotMatch(JSON.stringify(DB.all('SELECT * FROM comments')), /192\.0\.2/)
})

// The heartbeat with a stand-in for the network: answers[address] is what a check finds
const MINUTE = 60_000
function beating (DB, answers, env = {}) {
  let now = Date.now()
  const asked = []
  const servers = []
  const once = () => heartbeat({ DB, ...env }, LINKS, { now, look: async url => { asked.push(url); return answers[url] ?? 'up' }, servers: async () => servers.push(now) })
  // A day's first beat after 09:40 UTC goes to the MCP servers: beat again for the links
  const beat = async (minutes = 5) => {
    now += minutes * MINUTE
    const before = servers.length
    await once()
    if (servers.length > before) await once()
  }
  return { beat, asked, servers, state: id => DB.all('SELECT * FROM link_status').find(r => r.link === id) }
}
const RARE = 'https://rare.example/'
const downFrom = (send, id, place, n = 1) => Promise.all(Array.from({ length: n }, () => send('vote', { subject: `link:${id}`, kind: 'down', place, token: 't' })))

test('a report starts a check, three failed checks mark the link down, and two good ones clear it', async () => {
  const { DB, send, get } = site()
  const answers = {}
  const { beat, asked, state } = beating(DB, answers)
  // The walk finds that the site answers us, so a later failure can be believed
  await beat()
  assert.ok(state('rare').seen > 0)
  assert.equal(state('fenced'), undefined, 'a .mil-only site is never asked')
  answers[RARE] = 'down'
  await downFrom(send, 'rare', 'home')
  assert.equal(state('rare').state, 'checking')
  await beat(); await beat()
  assert.deepEqual([state('rare').state, state('rare').fails], ['checking', 2])
  await beat()
  assert.equal(state('rare').state, 'down')
  const { marked } = await get('votes')
  assert.deepEqual(Object.keys(marked), ['rare'])
  assert.equal(marked.rare.state, 'down')
  assert.ok(marked.rare.since < Date.now() + 11 * MINUTE, 'since the first failed check')
  // Marked down, it is asked every half hour, not every beat
  const before = asked.filter(url => url === RARE).length
  await beat(); await beat()
  assert.equal(asked.filter(url => url === RARE).length, before)
  await beat(30)
  assert.equal(asked.filter(url => url === RARE).length, before + 1)
  // A visitor says it opened: the next beat checks, and a second good check clears the mark
  answers[RARE] = 'up'
  assert.equal((await send('opened', { link: 'rare', yes: true, token: 't' })).status, 200)
  await beat()
  assert.deepEqual([state('rare').state, state('rare').oks], ['down', 1])
  await beat()
  assert.equal(state('rare').state, 'up')
  assert.deepEqual((await get('votes')).marked, {})
})

test('a report about a site that answers marks nothing, and reports then rest', async () => {
  const { DB, send } = site()
  const { beat, asked, state } = beating(DB, {})
  await beat()
  await downFrom(send, 'rare', 'home')
  await beat()
  assert.equal(state('rare').state, 'up')
  assert.ok(state('rare').rest > Date.now())
  const before = asked.length
  await downFrom(send, 'rare', 'home', 3)
  assert.equal(state('rare').state, 'up')
  await beat()
  // Only the walk asked anything
  assert.ok(asked.length - before <= 4)
})

test('one failed check, or a site that refuses us, never marks a link down', async () => {
  const { DB, send } = site()
  const answers = {}
  const { beat, state } = beating(DB, answers)
  await beat()
  // Down once, then back
  answers[RARE] = 'down'
  await downFrom(send, 'rare', 'home')
  await beat()
  answers[RARE] = 'up'
  await beat()
  assert.equal(state('rare').state, 'up')
  // A site that has never answered us: a failure says nothing
  const fresh = site()
  const other = beating(fresh.DB, { [RARE]: 'down', 'https://mypay.dfas.mil/': 'unknown' })
  await downFrom(fresh.send, 'rare', 'home')
  for (let i = 0; i < 4; i++) await other.beat()
  assert.deepEqual([other.state('rare').state, other.state('rare').seen], ['up', -1])
  assert.equal(other.state('pay').seen, -1)
})

test('a site we cannot check is marked only by many reports, and visitors clear it', async () => {
  const { DB, send, get } = site({ REPORTED_DOWN: '4' })
  const { beat, asked, state } = beating(DB, {}, { REPORTED_DOWN: '4' })
  // From home, a .mil-only site always looks down
  await downFrom(send, 'fenced', 'home', 6)
  assert.equal(state('fenced'), undefined)
  await downFrom(send, 'fenced', 'gov', 3)
  assert.equal(state('fenced'), undefined)
  await downFrom(send, 'fenced', 'gov')
  assert.equal((await get('votes')).marked.fenced.state, 'reported')
  // "Did it open?" needs the spam check, a listed link and a yes or no
  assert.equal((await send('opened', { link: 'fenced', yes: true })).status, 400)
  assert.equal((await send('opened', { link: 'gone', yes: true, token: 't' })).status, 400)
  assert.equal((await send('opened', { link: 'fenced', yes: 'yes', token: 't' })).status, 400)
  const first = await send('opened', { link: 'fenced', yes: true, token: 't' })
  assert.equal(state('fenced').state, 'reported')
  await send('opened', { link: 'fenced', yes: true, pass: first.pass })
  assert.equal(state('fenced').state, 'up')
  // Marked again, it runs out a day after the last report or "no"
  await downFrom(send, 'fenced', 'gov')
  await send('opened', { link: 'fenced', yes: false, token: 't' })
  await beat(23 * 60)
  assert.equal(state('fenced').state, 'reported')
  await beat(2 * 60)
  assert.equal(state('fenced').state, 'up')
  assert.ok(asked.every(url => new URL(url).hostname !== 'fenced.example.mil'))
})

test('the busier a link, the more reports start a check; the settings come from the worker', async () => {
  const analytics = JSON.parse(fs.readFileSync(new URL('../src/analytics.json', import.meta.url), 'utf8'))
  const [top] = analytics.ranges['30'].topLinks
  const s = settings({})
  assert.equal(reportsNeeded({ title: 'A Rarely Opened Site' }, s), 1)
  assert.equal(reportsNeeded({ title: top.title }, s), Math.min(5, Math.max(1, Math.round(0.03 * top.clicks / 30))))
  assert.equal(reportsNeeded({ title: top.title }, settings({ DOWN_REPORT_SHARE: '1', DOWN_REPORTS_MAX: '7' })), 7)
  assert.deepEqual([settings({ RECHECK_MINUTES: '45' }).RECHECK_MINUTES, settings({ RECHECK_MINUTES: 'soon' }).RECHECK_MINUTES, settings({ RECHECK_MINUTES: '' }).RECHECK_MINUTES], [45, 30, 30])
})

test('a check reads an answer, a refusal, a server error, an open port and nothing; the servers get one beat a day', async () => {
  const real = globalThis.fetch
  const seen = []
  globalThis.fetch = async (url, init) => { seen.push(init.headers['user-agent']); if (new URL(url).hostname !== 'a.example') throw new Error('no such host'); return new Response('', { status: Number(new URL(url).searchParams.get('s')) }) }
  const open = async host => host === 'cac.example'
  assert.deepEqual(await Promise.all(['https://a.example/?s=200', 'https://a.example/?s=503', 'https://a.example/?s=403', 'https://a.example/?s=404', 'https://gone.example/', 'https://cac.example/'].map(url => probe(url, open))), ['up', 'down', 'up', 'up', 'down', 'up'])
  assert.match(seen[0], /^aflink-link-check /)
  globalThis.fetch = real
  const { DB } = site()
  const { servers, asked } = beating(DB, {})
  const at = hour => heartbeat({ DB }, LINKS, { now: Date.parse(`2026-06-01T${hour}:00Z`), look: async url => { asked.push(url); return 'up' }, servers: async () => servers.push(hour) })
  await at('09:35'); await at('09:40'); await at('09:45'); await at('23:55')
  assert.deepEqual(servers, ['09:40'])
  assert.equal(asked.length, 6)
})
