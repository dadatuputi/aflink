// What the site sends to the worker, against the real SQL in an in-memory
// database. No network: Turnstile's answer is a stand-in.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { createFeedback, LIMITS } from '../search_worker/src/feedback.js'

const SITE = 'https://beta.example'
const LINKS = [{ contentId: 'pay', title: 'myPay', link: 'https://mypay.dfas.mil/' }]

// D1's interface over node:sqlite
function database () {
  const db = new DatabaseSync(':memory:')
  db.exec(fs.readFileSync(new URL('../search_worker/migrations/0001_suggestions.sql', import.meta.url), 'utf8'))
  const prepare = (sql, args = []) => ({
    bind: (...values) => prepare(sql, values),
    run: async () => db.prepare(sql).run(...args),
    first: async () => db.prepare(sql).get(...args) ?? null,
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
  const send = async (action, body, { origin = SITE, ip = '192.0.2.1' } = {}) => {
    const res = await handle(new Request(`${SITE}/feedback/${action}`, {
      method: 'POST', headers: { origin, 'cf-connecting-ip': ip }, body: typeof body === 'string' ? body : JSON.stringify(body),
    }), { DB, SIGNALS, TURNSTILE_SECRET: 'x', ...env }, action)
    return { status: res.status, ...await res.json() }
  }
  return { DB, points, send }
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
    count: 3, clicked: true, position: 2, seconds: 9, scrolled: 400, categories: ['PERSONNEL', 7],
    searches: [{ q: 'PT  Test', n: 0 }, { q: 'someone@example.com', n: 0 }, { q: '123-45-6789', n: 4 }], extra: 'dropped',
  })
  assert.deepEqual(points, [['visit', 'personnel', '[{"q":"pt test","n":0},{"q":null,"n":0},{"q":null,"n":4}]', 3, 1, 2, 9, 100, 2]])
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
