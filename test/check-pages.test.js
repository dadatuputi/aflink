// The weekly page check reports a page only when the site says it does not exist.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'

import { checkPages, inScope, issueBody, longDown } from '../scripts/check-pages.js'
import { servedLinks } from '../scripts/served-links.js'
import { runScript } from './workflow-script.js'

test('only a page that is gone twice in a row is reported', async t => {
  const hits = {}
  const server = http.createServer((req, res) => {
    const n = hits[req.url] = (hits[req.url] ?? 0) + 1
    if (req.url === '/moved') return res.writeHead(302, { location: '/gone' }).end()
    res.statusCode = { '/ok': 200, '/login': 403, '/broken': 500, '/gone': 404, '/removed': 410, '/blip': n === 1 ? 404 : 200 }[req.url]
    res.end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}`
  const links = ['/ok', '/login', '/broken', '/gone', '/removed', '/blip', '/moved'].map(path => ({ title: path, url: base + path }))
  links.push({ title: 'refused', url: 'http://127.0.0.1:1/' })
  const { checked, gone } = await checkPages(links, { retryMs: 1 })
  assert.deepEqual(gone.map(l => l.title), ['/gone', '/removed', '/moved'])
  assert.equal(checked.length, links.length)
  assert.equal(typeof checked.at(-1).status, 'string')
})

test('.mil pages and unparseable URLs are left out', () => {
  assert.deepEqual(['www.my.af.mil', 'af.mil', 'www.tsp.gov', 'example.com', '(unparseable URL)'].filter(host => inScope({ host })), ['www.tsp.gov', 'example.com'])
})

test('an issue is opened once for a page, updated while open, and not reopened for the same page', async () => {
  const a = { title: 'A', url: 'https://example.com/a' }, b = { title: 'B', url: 'https://example.com/b' }
  const run = async (gone, last) => (await runScript('page_check', 'Open an issue when another link is gone or down', {
    files: gone.length ? { '/tmp/dead_pages.md': issueBody(gone) } : {},
    api: { listForRepo: async () => ({ data: last ? [last] : [] }) },
  })).calls.map(([method]) => method)
  const issue = (state, ...gone) => ({ number: 5, state, body: issueBody(gone) })
  assert.deepEqual(await run([]), [])
  assert.deepEqual(await run([a]), ['create'])
  assert.deepEqual(await run([a], issue('open', a)), [])
  assert.deepEqual(await run([a], issue('closed', a, b)), [])
  assert.deepEqual(await run([a, b], issue('open', a)), ['update'])
  assert.deepEqual(await run([a, b], issue('closed', a)), ['create'])
  // Listed as down before, gone now: another matter
  const wasDown = { number: 5, state: 'closed', body: issueBody([], [{ ...a, since: '2027-01-12' }]) }
  assert.deepEqual(await run([a], wasDown), ['create'])
})

test('a link joins the issue once it has been marked down for a week', () => {
  const now = Date.parse('2027-01-20T00:00:00Z'), ago = days => now - days * 86_400_000
  const link = id => ({ contentId: id, title: id, url: `https://example.com/${id}` })
  const marked = { long: { state: 'down', since: ago(8) }, week: { state: 'down', since: ago(7) }, new: { state: 'down', since: ago(6) }, said: { state: 'reported', since: ago(30) }, unlisted: { state: 'down', since: ago(30) } }
  const down = longDown(marked, ['long', 'week', 'new', 'said', 'fine'].map(link), now)
  assert.deepEqual(down.map(l => [l.title, l.since]), [['long', '2027-01-12'], ['week', '2027-01-13']])
  assert.match(issueBody([], down), /^These sites .*\n\n- `long`: `https:\/\/example\.com\/long`, down since 2027-01-12\n/)
  assert.doesNotMatch(issueBody([link('a')]), /days or more/)
  // The site's own links carry the id the marks are kept under
  const [own] = servedLinks()
  assert.deepEqual(longDown({ [own.contentId]: marked.long }, servedLinks(), now).map(l => l.url), [own.url])
})
