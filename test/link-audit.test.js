// The audit scripts (check-trust.js, scan-reputation.js) must see the link set
// the site actually serves: overrides applied, deletions gone, unofficial links
// only where asked for. A drift here means auditing links nobody can click, or
// missing ones they can.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { readLinkFiles, assembleLinks } from '../scripts/assemble-links.js'
import { servedLinks } from '../scripts/served-links.js'
import { allowlist, trusted } from '../scripts/trusted-host.js'
import { inScope, sbFindings, vtFlagged, safeBrowsing, virusTotal, virusTotalPass, verdict } from '../scripts/scan-reputation.js'

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aflink-links-'))
  const write = (name, data) => fs.writeFileSync(path.join(dir, name), JSON.stringify(data))
  write('links_af.json', { afpCategorizedLinksDto: { links: { 'WEATHER & TIME': [
    { title: 'AFW-WEBS', link: 'https://weather.af.mil', contentId: 'a1' },
    { title: 'Portal Page', link: '/portal/page', contentId: 'a2' },
    { title: 'Retired Tool', link: 'https://gone.af.mil', contentId: 'a3' },
  ]}}})
  write('links_other.json', { OTHER: [{ title: 'milSuite', link: 'https://www.milsuite.mil', contentId: 'o1' }] })
  write('links_unofficial.json', { UNOFFICIAL: [{ title: 'MilitaryCAC', link: 'https://militarycac.com/', contentId: 'u1' }] })
  write('links_descriptions.json', { descriptions: {} })
  write('links_override.json', [
    // Newer override written first: application order must follow timestamps
    { match: 'a1', link: 'https://weather.example.com/', timestamp: 200 },
    { match: 'a1', title: 'Old Name', link: 'https://stale.example.com/', timestamp: 100 },
    { match: 'a3', timestamp: 150 },
  ])
  return dir
}

test('served links apply overrides newest-last and drop deletions', () => {
  const links = servedLinks({ dir: fixture() })
  assert.deepEqual(links.map(l => l.title), ['Old Name', 'Portal Page', 'milSuite'])
  assert.equal(links[0].url, 'https://weather.example.com/')
  assert.equal(links[0].host, 'weather.example.com')
  assert.equal(links[1].url, 'https://www.my.af.mil/portal/page')
})

test('a deleted link that a later override restores is audited again', () => {
  const dir = fixture()
  const file = path.join(dir, 'links_override.json')
  fs.writeFileSync(file, JSON.stringify([...JSON.parse(fs.readFileSync(file)), { match: 'a3', link: 'https://back.example.com/', timestamp: 300 }]))
  assert.ok(servedLinks({ dir }).some(l => l.url === 'https://back.example.com/'))
})

test('a retired link is still audited, because its domain can come back', () => {
  const dir = fixture()
  const gone = { seen: true, strikes: 3, failingSince: '2020-01-01' }
  fs.writeFileSync(path.join(dir, 'link_health.json'), JSON.stringify({ 'www.milsuite.mil': gone, 'militarycac.com': gone }))
  assert.equal(assembleLinks(readLinkFiles(dir), { today: '2026-01-01' }).retiredCount, 1)
  const hosts = new Set(servedLinks({ dir, unofficial: true }).map(l => l.host))
  assert.ok(hosts.has('www.milsuite.mil') && hosts.has('militarycac.com'))
})

test('a host is trusted by its ending or by the allowlist, never by resemblance', () => {
  for (const host of ['www.my.af.mil', 'www.usa.gov', 'www.afit.edu', ...allowlist]) assert.ok(trusted(host), host)
  for (const host of ['example.com', 'my.af.mil.example.com', 'examplemil', `x.${[...allowlist][0]}`, '(unparseable URL)']) assert.ok(!trusted(host), host)
})

test('unofficial links are included only when asked for', () => {
  const dir = fixture()
  assert.ok(!servedLinks({ dir }).some(l => l.host === 'militarycac.com'))
  assert.ok(servedLinks({ dir, unofficial: true }).some(l => l.host === 'militarycac.com'))
})

test('reputation scan covers everything outside .mil/.gov, .edu included', () => {
  assert.ok(!inScope('weather.af.mil'))
  assert.ok(!inScope('www.usa.gov'))
  assert.ok(inScope('www.afit.edu'))
  assert.ok(inScope('militarycac.com'))
  assert.ok(!inScope('(unparseable URL)'))
})

test('a Safe Browsing threat flags every link it covers, or stands alone', () => {
  const links = [
    { title: 'X', url: 'https://www.a.com/x/1?q=2', host: 'www.a.com' },
    { title: 'Y', url: 'https://a.com/y', host: 'a.com' },
    { title: 'Z', url: 'https://nota.com/', host: 'nota.com' },
  ]
  const flagged = url => sbFindings(links, [{ url, threatTypes: ['MALWARE'] }]).map(f => f.title)
  for (const url of ['a.com/', 'https://a.com/', 'http://a.com']) assert.deepEqual(flagged(url), ['X', 'Y'], url)
  assert.deepEqual(flagged('www.a.com/x/'), ['X'])
  assert.deepEqual(flagged('https://www.a.com/x/1?q=2'), ['X'])
  assert.deepEqual(flagged('https://elsewhere.com/'), ['https://elsewhere.com/'])
  const twice = sbFindings(links, [{ url: 'a.com/', threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING'] }, { url: 'a.com/y', threatTypes: ['MALWARE'] }])
  assert.deepEqual(twice.map(f => f.verdict), ['MALWARE, SOCIAL_ENGINEERING', 'MALWARE, SOCIAL_ENGINEERING'])
})

test('VirusTotal needs two engines to agree', () => {
  assert.ok(!vtFlagged(null))
  assert.ok(!vtFlagged({ malicious: 1, suspicious: 0 }))
  assert.ok(vtFlagged({ malicious: 1, suspicious: 1 }))
  assert.ok(vtFlagged({ malicious: 3, suspicious: 0 }))
})

test('API clients send the documented request shapes', async () => {
  const calls = []
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, opts })
    if (url.includes('safebrowsing')) return new Response('{}')
    return new Response(JSON.stringify({ data: { attributes: { last_analysis_stats: { malicious: 2, suspicious: 0 } } } }))
  }
  const urls = Array.from({ length: 21 }, (_, i) => `https://a.com/${i}?x=1&y=2`)
  assert.deepEqual(await safeBrowsing([...urls, urls[0]], 'K'), [])
  const sent = calls.splice(0).map(c => ({ ...c, url: new URL(c.url) }))
  assert.equal(sent.length, 2)
  assert.equal(sent[0].url.pathname, '/v5/urls:search')
  assert.equal(sent[0].url.searchParams.get('alt'), 'json')
  assert.deepEqual(sent.flatMap(c => c.url.searchParams.getAll('urls')), urls)
  assert.equal(sent[0].opts.headers['x-goog-api-key'], 'K')

  assert.deepEqual(await virusTotal('a.com', 'V'), { malicious: 2, suspicious: 0 })
  assert.equal(calls[0].url, 'https://www.virustotal.com/api/v3/domains/a.com')
  assert.equal(calls[0].opts.headers['x-apikey'], 'V')
})

test('VirusTotal rate limiting waits and retries once', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    if (calls === 1) return new Response('', { status: 429 })
    return new Response(JSON.stringify({ data: { attributes: { last_analysis_stats: { malicious: 0, suspicious: 0 } } } }))
  }
  assert.deepEqual(await virusTotal('a.com', 'V', { retryMs: 0 }), { malicious: 0, suspicious: 0 })
  assert.equal(calls, 2)
})

test('one host failing keeps the findings from the others', async () => {
  globalThis.fetch = async url => path.posix.basename(String(url)) === 'down.com'
    ? new Response('', { status: 503 })
    : new Response(JSON.stringify({ data: { attributes: { last_analysis_stats: { malicious: 3, suspicious: 0 } } } }))
  process.env.VT_API_KEY = 'V'
  const links = ['down.com', 'bad.com'].map(host => ({ title: host, url: `https://${host}/`, host }))
  const { findings, errors } = await virusTotalPass(links, { intervalMs: 0 })
  assert.deepEqual(findings.map(f => f.host), ['bad.com'])
  assert.deepEqual(errors, ['VirusTotal down.com: HTTP 503'])
})

test('a link request always gets a verdict', () => {
  const sources = 'Safe Browsing'
  const finding = { title: 'X', host: 'a.com', source: 'Safe Browsing', verdict: 'MALWARE' }
  assert.match(verdict({ url: 'https://a.com/', host: 'a.com', findings: [], sources }), /safe\./)
  assert.match(verdict({ url: 'https://a.com/', host: 'a.com', findings: [finding], sources }), /UNSAFE[\s\S]*MALWARE/)
  const safe = verdict({ url: 'https://a.com/p?q=1', host: 'a.com', findings: [], sources })
  assert.ok(safe.includes('https://transparencyreport.google.com/safe-browsing/search?url=https%3A%2F%2Fa.com%2Fp%3Fq%3D1'))
  assert.ok(safe.includes('https://www.virustotal.com/gui/domain/a.com'))
  assert.match(verdict({ url: 'https://x.af.mil/', host: 'x.af.mil', findings: [], sources }), /official domain/)
  for (const url of ['javascript:alert(1)', 'https://www.my.af.mil@example.com/login']) {
    assert.match(verdict({ url, host: 'example.com', findings: [], sources }), /not a valid URL/)
  }
  assert.match(verdict({ url: 'https://a.com/', host: 'a.com', findings: [], sources, incomplete: true }), /could not complete[\s\S]*`https:\/\/a\.com\/`/)
  // Nothing in the URL or a title gets out of its code span or report link
  const hostile = verdict({ url: 'https://a.com/`@octocat`)', host: 'a.com', findings: [{ ...finding, title: '`@octocat` | [x](https://b.com)', url: 'https://a.com/)' }], sources })
  assert.doesNotMatch(hostile.replace(/`[^`]*`/g, ''), /octocat\b(?!%60)|b\.com|\)\)/)
  assert.match(verdict({ url: 'nope', host: '(unparseable URL)', findings: [], sources }), /not a valid URL/)
})
