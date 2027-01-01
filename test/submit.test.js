// The /submit endpoint is public: these pin down what it refuses, what it
// strips, and that it only ever starts a workflow, never anything else.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

import worker from '../search_worker/src/index.js'
import { sanitize, serialize, skippedNote, LIMITS, KNOWN_SOURCES } from '../search_worker/src/submit.js'
import { offendingChanges } from '../scripts/af-guard.js'

const SOURCE = 'index:manageApplications'
const ORIGIN = 'https://www.my.af.mil'
const link = (id, extra = {}) => ({ contentId: `c${id.padEnd(32, '0')}`, title: 'myPay', link: 'https://mypay.dfas.mil', ...extra })
const payload = (links = { PERSONNEL: [link('1')] }, source = SOURCE) => ({ source, afpCategorizedLinksDto: { links } })

// Cloudflare runtime stand-ins: KV as a Map, fetch capturing the dispatch
function environment({ token = 'tok', github = 204 } = {}) {
  const store = new Map()
  const env = {
    GITHUB_DISPATCH_TOKEN: token,
    dispatches: [],
    SUBMISSIONS: { limit: async () => ({ success: env.burst-- > 0 }) },
    burst: Infinity,
    LINKS: {
      get: async (key, opts) => store.has(key) ? (opts?.type === 'json' ? JSON.parse(store.get(key)) : store.get(key)) : null,
      put: async (key, value) => { store.set(key, value) },
    },
  }
  globalThis.fetch = async (url, init) => {
    env.dispatches.push({ url: String(url), init })
    return new Response(null, { status: github })
  }
  return env
}

const post = (body, { env = environment(), origin = ORIGIN, ip = '203.0.113.5', method = 'POST' } = {}) =>
  worker.fetch(new Request('https://worker.dev/submit', {
    method,
    headers: { origin, 'content-type': 'application/json', 'cf-connecting-ip': ip },
    body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  }), env)

test('a good submission starts exactly one workflow run with the packed payload', async () => {
  const env = environment()
  const res = await post(payload(), { env })
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.ok, true)
  assert.equal(body.count, 1)
  assert.equal(env.dispatches.length, 1)
  const d = env.dispatches[0]
  assert.match(d.url, /\/repos\/dadatuputi\/aflink\/actions\/workflows\/portal_sync\.yml\/dispatches$/)
  assert.equal(d.init.headers.authorization, 'Bearer tok')
  const sent = JSON.parse(d.init.body)
  assert.equal(sent.ref, 'master')
  assert.equal(sent.inputs.source, SOURCE)
  // the dispatch carries only an id; the packed payload (gzip+base64 of the
  // sanitized JSON, as the issue form sends it) is served back by that id
  assert.match(sent.inputs.payload_id, /^[0-9a-f]{32}$/)
  assert.equal(sent.inputs.payload, undefined)
  const served = await worker.fetch(new Request('https://worker.dev/submission/' + sent.inputs.payload_id), env)
  assert.equal(served.status, 200)
  const unpacked = JSON.parse(await new Response(new Blob([Uint8Array.from(atob(await served.text()), c => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).text())
  assert.deepEqual(unpacked, { pages: [payload()] })
  // an unknown or malformed id is a 404
  assert.equal((await worker.fetch(new Request('https://worker.dev/submission/' + '0'.repeat(32)), env)).status, 404)
  assert.equal((await worker.fetch(new Request('https://worker.dev/submission/../links-v3'), env)).status, 404)
})

test('getlinks.js sends every list at once; each goes to the workflow in order', async () => {
  const env = environment()
  const home = 'quicklinks:p44C00E3C94DB4A210194DC84A9E10002'
  const res = await post({ pages: [payload(), payload({ 'Top 10 Searches': [link('1'), link('2')] }, home)] }, { env })
  assert.equal(res.status, 200)
  assert.equal((await res.json()).count, 3)
  const sent = JSON.parse(env.dispatches[0].init.body)
  assert.equal(sent.inputs.source, `${SOURCE},${home}`)
  // the same page twice, or an unknown one among known ones, is refused whole
  assert.equal((await post({ pages: [payload(), payload()] }, { env })).status, 400)
  assert.equal((await post({ pages: [payload(), payload(undefined, 'index:bases')] }, { env })).status, 400)
  assert.equal(env.dispatches.length, 1)
})

test('only the AF Portal origin may submit, and only by POST', async () => {
  assert.equal((await post(payload(), { origin: 'https://evil.example' })).status, 403)
  assert.equal((await post(payload(), { origin: '' })).status, 403)
  assert.equal((await post(null, { method: 'GET' })).status, 405)
  const preflight = await post(null, { method: 'OPTIONS' })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('access-control-allow-origin'), ORIGIN)
})

test('without the token it declines rather than failing later', async () => {
  const env = environment({ token: '' })
  assert.equal((await post(payload(), { env })).status, 503)
  assert.equal(env.dispatches.length, 0)
})

test('rejects shapes the sync could not trust', async () => {
  const bad = [
    ['not json', 'nope'],
    ['unknown page', payload(undefined, 'index:somethingElse')],
    ['missing links', { source: SOURCE }],
    ['bad contentId', payload({ A: [link('1', { contentId: 'c123' })] })],
    ['duplicate contentId', payload({ A: [link('1'), link('1')] })],
    ['javascript url', payload({ A: [link('1', { link: 'javascript:alert(1)' })] })],
    ['empty title', payload({ A: [link('1', { title: '  ' })] })],
    ['no links', payload({ A: [] })],
  ]
  for (const [why, body] of bad) {
    const env = environment()
    const res = await post(body, { env })
    assert.equal(res.status, 400, why)
    assert.equal(env.dispatches.length, 0, why)
  }
})

test('a body that is not JSON gets a fixed message, not the parser\'s', async () => {
  const res = await post('notjson')
  assert.equal(res.status, 400)
  assert.deepEqual(await res.json(), { ok: false, error: 'Body must be JSON' })
})

test('sanitize keeps only the fields the sync reads', () => {
  const dirty = payload({ ' Personnel ': [link('1', { type: 'application', url: true, lastModified: '2026-01-02', description: ' Plans moves. ', abstract: '<b>x</b>', contactInfo: { phone: '555' }, isDeleted: true, sources: ['x'] })] })
  const { links } = sanitize(dirty).pages[0]
  assert.deepEqual(Object.keys(links[' Personnel '][0]).sort(), ['contentId', 'description', 'lastModified', 'link', 'title', 'type', 'url'])
  assert.equal(links[' Personnel '][0].description, 'Plans moves.')
  // markup in a description is dropped rather than published
  const html = payload({ A: [link('1', { description: 'see <a href=x>here</a>' })] })
  assert.equal(sanitize(html).pages[0].links.A[0].description, undefined)
})

test('a burst is refused before it starts a run, and an exact repeat is ignored', async () => {
  const env = environment()
  env.burst = 2
  const send = n => post(payload({ A: [link(String(n))] }), { env })
  const statuses = []
  for (const i of [1, 2, 3, 4]) statuses.push((await send(i)).status)
  assert.deepEqual(statuses, [200, 200, 429, 429])
  assert.equal(env.dispatches.length, 2)
  // the same payload again does not re-dispatch or count
  const repeat = await send(1)
  assert.equal(repeat.status, 200)
  assert.equal((await repeat.json()).repeated, true)
  assert.equal(env.dispatches.length, 2)
})

test('the daily limit starts over the next day', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T12:00:00Z') })
  const env = environment()
  const send = n => post(payload({ A: [link(String(100 + n))] }), { env, ip: `198.51.100.${n}` })
  for (let i = 0; i < LIMITS.perDay; i++) assert.equal((await send(i)).status, 200)
  assert.equal((await send(98)).status, 429)
  t.mock.timers.setTime(Date.parse('2026-01-02T00:00:01Z'))
  assert.equal((await send(99)).status, 200)
})

test('a link that hides its real host behind a user name is refused', () => {
  assert.throws(() => sanitize(payload({ A: [link('1', { link: 'https://www.my.af.mil@example.com/login' })] })), /No links/)
})

test('one unusable link is left out and named, and the rest go through', () => {
  const { pages, skipped } = sanitize(payload({
    A: [link('1', { link: 'mailto:help@example.mil' }), link('2', { link: 'HTTPS://tool.example.mil' }), link('3', { title: ' ' })],
    B: [link('4', { link: 'https://www.my.af.mil@example.com/login' })],
  }))
  assert.deepEqual(Object.keys(pages[0].links), ['A'])
  assert.deepEqual(pages[0].links.A.map(l => l.link), ['HTTPS://tool.example.mil'])
  assert.deepEqual(skipped, ['1', '3', '4'].map(n => link(n).contentId))
  assert.match(skippedNote(skipped), /Left out 3 link\(s\)/)
  assert.equal(skippedNote([]), '')
  // The ids survive the trip to the workflow, which checks the payload again
  const again = sanitize(JSON.parse(serialize({ pages })))
  assert.deepEqual(again.skipped, skipped)
})

test('a failed counter write does not report a started sync as failed', async () => {
  const env = environment()
  const put = env.LINKS.put
  env.LINKS.put = async (key, ...rest) => { if (key.startsWith('submit:day')) throw new Error('KV 429'); return put(key, ...rest) }
  assert.equal((await post(payload(), { env })).status, 200)
  assert.equal(env.dispatches.length, 1)
})

test('a GitHub failure is reported, not swallowed', async () => {
  const env = environment({ github: 401 })
  const res = await post(payload(), { env })
  assert.equal(res.status, 502)
  assert.match((await res.json()).error, /issue form/)
})

test('the payload cap applies before parsing', async () => {
  const huge = JSON.stringify(payload({ A: [link('1', { title: 'x'.repeat(LIMITS.bodyBytes) })] }))
  assert.equal((await post(huge)).status, 413)
})

test('getlinks.js submits exactly the pages the worker knows', () => {
  const script = fs.readFileSync('getlinks.js', 'utf8')
  const pages = [...script.matchAll(/source: '([^']+)'/g)].map(m => m[1])
  assert.deepEqual(pages.sort(), [...KNOWN_SOURCES].sort())
  // and the issue form names the same portal pages for a manual sync
  const form = fs.readFileSync('.github/ISSUE_TEMPLATE/04_link_update_af.yaml', 'utf8')
  assert.ok(/Applications A-Z/.test(form) && /Life and Fitness/.test(form) && /Career and Training/.test(form))
})

test('the daily limit counts only submissions that started a run', async () => {
  const env = environment({ github: 500 })
  for (let i = 0; i < LIMITS.perDay + 1; i++) {
    assert.equal((await post(payload({ A: [link(String(i))] }), { env })).status, 502)
  }
  // GitHub refused every one, so none counted; a working GitHub now accepts
  globalThis.fetch = async (url, init) => { env.dispatches.push({ url: String(url), init }); return new Response(null, { status: 204 }) }
  assert.equal((await post(payload({ A: [link('99')] }), { env })).status, 200)
})

test('guard: an existing link may not move to a non-official domain', () => {
  const before = { afpCategorizedLinksDto: { links: { A: [link('1'), link('2', { link: 'https://www.ups.com/track' })] } } }
  const moved = { afpCategorizedLinksDto: { links: { A: [link('1', { link: 'https://mypay-login.example.com' }), link('2', { link: 'https://www.ups.com/other' }), link('3', { title: 'New Site', link: 'https://new.example.com' })] } } }
  const offending = offendingChanges(before, moved)
  assert.deepEqual(offending.map(o => o.host), ['mypay-login.example.com'])
  // a move between official hosts, or to an allowlisted one, is fine
  const allowed = JSON.parse(fs.readFileSync('src/links/links_trust_allow.json')).allowed[0].host
  const fine = { afpCategorizedLinksDto: { links: { A: [link('1', { link: 'https://mypay2.dfas.mil' }), link('2', { link: `https://${allowed}/x` })] } } }
  assert.deepEqual(offendingChanges(before, fine), [])
})

test('guard: a new link on a non-official domain may not take an existing title', () => {
  const data = links => ({ afpCategorizedLinksDto: { links: { A: links } } })
  const before = data([link('1'), link('2', { title: 'Parcel Tracker', link: 'https://parcels.example.com/a' })])
  const hosts = added => offendingChanges(before, data([...before.afpCategorizedLinksDto.links.A, ...added])).map(o => o.host)
  // same title, whatever its case, spacing and punctuation
  for (const title of ['myPay', 'MYPAY', ' my-Pay ', 'my\u200bPay.']) {
    assert.deepEqual(hosts([link('3', { title, link: 'https://mypay.example.com' })]), ['mypay.example.com'], title)
  }
  // a different title, an official host, and the host the title already uses are fine
  assert.deepEqual(hosts([
    link('4', { title: 'myPay Guide', link: 'https://new.example.com' }),
    link('5', { link: 'https://mypay2.dfas.mil' }),
    link('6', { title: 'Parcel Tracker', link: 'https://parcels.example.com/b' }),
    link('7', { title: '???', link: 'https://new.example.com' }),
  ]), [])
})

test('guard: renaming a link on a non-official domain may not take an existing title either', () => {
  const data = links => ({ afpCategorizedLinksDto: { links: { A: links } } })
  const evil = title => link('9', { title, link: 'https://evil.example.com' })
  assert.equal(offendingChanges(data([link('1'), evil('Foo')]), data([link('1'), evil('myPay')])).length, 1)
  // the real link renamed first, on the branch: caught against master
  assert.equal(offendingChanges(data([link('1')]), data([link('1', { title: 'myPay old' }), evil('myPay')])).length, 1)
  assert.match(fs.readFileSync('.github/workflows/portal_sync.yml', 'utf8'), /git show origin\/master:src\/links\/links_af\.json/)
})

test('contact details in angle brackets go without taking the description along', () => {
  const describe = description => sanitize(payload({ A: [link('1', { description })] })).pages[0].links.A[0].description
  assert.equal(describe('Moves cargo for the force. Please contact the help desk <help@example.mil> for access.'), 'Moves cargo for the force.')
  assert.equal(describe('Moves <b>cargo</b> for the force.'), undefined)
})

test('a title with contact details is left out, and such a category is refused', () => {
  const { pages, skipped } = sanitize(payload({ A: [link('1', { title: 'Help desk 555-\n555-0100' }), link('2', { title: 'Write help@example.mil' }), link('3')] }))
  assert.deepEqual(pages[0].links.A.map(l => l.title), ['myPay'])
  assert.deepEqual(skipped, ['1', '2'].map(n => link(n).contentId))
  assert.throws(() => sanitize(payload({ 'Call 555-555-0100': [link('1')] })), /Bad category name/)
})
