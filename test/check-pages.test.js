// The weekly page check reports a page only when the site says it does not exist.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'

import { checkPages, inScope, issueBody } from '../scripts/check-pages.js'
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
  const run = async (gone, last) => (await runScript('page_check', 'Open an issue when another page is gone', {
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
})
