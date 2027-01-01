// aflink's own notes on links (links_notes.json), the beta's proposed links,
// the watchlist of searches that must work, and the MCP server directory.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

import { assembleLinks, readLinkFiles } from '../scripts/assemble-links.js'
import { TAGS } from '../search_worker/src/feedback.js'
import { createWorker } from '../search_worker/src/index.js'
import { buildLinks } from '../search_worker/build-links.js'

const read = file => JSON.parse(fs.readFileSync(new URL(file, import.meta.url)))
const notes = read('../src/links/links_notes.json')
const assembled = beta => {
  const { links, unofficial } = assembleLinks(readLinkFiles('src/links', { beta }), { today: new Date().toISOString().slice(0, 10) })
  return [...Object.values(links).flat(), ...unofficial]
}

test('notes use known tags, and no term twice', () => {
  for (const [id, { tags = [], terms = [] }] of Object.entries(notes.notes)) {
    assert.deepEqual(tags.filter(t => !TAGS.includes(t)), [], id)
    assert.equal(new Set(terms).size, terms.length, `${id} repeats a term`)
  }
})

test('a merged row is gone, and its name finds the row that stayed', () => {
  const links = assembled(false)
  for (const [from, into] of Object.entries(notes.merged)) {
    assert.ok(!links.some(l => l.contentId === from), from)
    const kept = links.find(l => l.contentId === into)
    if (kept) assert.ok(kept.terms, into)
  }
})

test('rows that no longer share an address are not merged', () => {
  const files = readLinkFiles('src/links', { beta: false })
  const [from, into] = Object.entries(files.notes.merged)[0]
  for (const list of [...Object.values(files.af.afpCategorizedLinksDto.links), files.other.OTHER]) {
    for (const link of list) if (link.contentId === from) link.link = 'https://elsewhere.af.mil/'
  }
  const { links } = assembleLinks(files, { today: '2026-12-25' })
  assert.deepEqual(Object.values(links).flat().filter(l => [from, into].includes(l.contentId)).length, 2)
})

test('proposed links are in a beta build only, each new to the list', () => {
  const address = l => l.link.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').toLowerCase()
  const now = assembled(false)
  const proposed = assembled(true).filter(l => l.contentId.startsWith('proposed-'))
  assert.ok(proposed.length)
  assert.ok(!now.some(l => l.contentId.startsWith('proposed-')))
  for (const link of proposed) {
    assert.ok(!now.some(l => address(l) === address(link)), link.title)
    assert.ok(link.summary, link.title)
  }
})

test('watchlist searches bring up their link', async () => {
  const worker = createWorker(buildLinks())
  const listed = new Set(assembled(false).map(l => l.title))
  const { searches, first } = read('../src/links/watchlist.json')
  for (const [query, expected, places] of [...Object.entries(searches).map(s => [...s, 4]), ...Object.entries(first).map(s => [...s, 1])]) {
    const res = await worker.fetch(new Request('https://worker.dev/search/' + encodeURIComponent(query)), {})
    const titles = (await res.json())[1].slice(0, places).map(s => s.split('\u200b')[0])
    // A link that has left the list is no fault of the search
    if (listed.has(expected)) assert.ok(titles.includes(expected), `${query}: ${titles.join('; ')}`)
  }
})

test('an unofficial link never comes before an official one that matches by name', async () => {
  const worker = createWorker(buildLinks())
  for (const query of ['epb', 'afi']) {
    const res = await worker.fetch(new Request('https://worker.dev/search/' + query), {})
    const unofficial = (await res.json())[1].map(s => s.includes('{UNOFFICIAL}'))
    const first = unofficial.indexOf(true)
    if (unofficial.includes(false)) assert.notEqual(first, 0, query)
  }
})

test('the MCP directory is complete, and names only public https addresses', () => {
  const { groups, servers } = read('../src/mcp_servers.json')
  for (const s of servers) {
    assert.ok(s.name && s.what && s.operator && s.source && groups[s.group], s.name)
    for (const url of [s.url, s.endpoint].filter(Boolean)) assert.equal(new URL(url).protocol, 'https:')
  }
  assert.equal(new Set(servers.map(s => s.name)).size, servers.length)
})
