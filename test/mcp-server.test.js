// The MCP endpoint (POST /mcp on the search worker) answers from the same link
// list and matching rules as the page and the address-bar suggestions, so an
// agent finds what a person searching aflink.us would find.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

import { createWorker } from '../search_worker/src/index.js'
import { SERVER_NAME, SERVER_VERSION } from '../search_worker/src/mcp.js'

const readJson = p => JSON.parse(fs.readFileSync(new URL(p, import.meta.url)))
const MODERN = '2026-07-28'
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26']

const LINKS_JSON = {
  links: [
    { category: 'WEATHER & TIME', links: [
      { title: 'AFW-WEBS (Air Force Weather-Web Services)', link: 'https://weather.af.mil', summary: 'Forecasts and observations' },
      { title: 'Retired Weather Tool', link: 'https://gone.af.mil', isDeleted: true },
    ]},
    { category: 'OTHER', links: [
      { title: 'milSuite', link: 'https://www.milsuite.mil' },
    ]},
  ],
  unofficial: [
    { title: 'MilitaryCAC (CAC setup and troubleshooting)', link: 'https://militarycac.com/' },
  ],
}

function environment(linksJson = LINKS_JSON) {
  return { worker: createWorker(linksJson) }
}

function post(body, { env = environment(), headers = {} } = {}) {
  return env.worker.fetch(new Request('https://worker.dev/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }), env)
}

// A 2026-07-28 request names its version and client in _meta and repeats the
// method and tool in headers
function modern(method, params = {}) {
  return {
    body: { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: {
      'io.modelcontextprotocol/protocolVersion': MODERN,
      'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' },
      'io.modelcontextprotocol/clientCapabilities': {},
    } } },
    headers: { 'mcp-protocol-version': MODERN, 'mcp-method': method, ...(params.name && { 'mcp-name': params.name }) },
  }
}

// The one JSON-RPC message in a response, sent as JSON or as an event stream
async function message(res) {
  const text = await res.text()
  if (/^application\/json/.test(res.headers.get('content-type'))) return JSON.parse(text)
  assert.match(res.headers.get('content-type'), /^text\/event-stream/)
  const data = text.split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)))
  assert.equal(data.length, 1)
  return data[0]
}

async function rpc(method, params, { era = 'legacy', env, status = 200 } = {}) {
  const { body, headers } = era === 'modern' ? modern(method, params) : { body: { jsonrpc: '2.0', id: 1, method, params } }
  const res = await post(body, { env, headers })
  assert.equal(res.status, status)
  assert.equal(res.headers.get('access-control-allow-origin'), '*')
  assert.equal(res.headers.get('mcp-session-id'), null)
  const answer = await message(res)
  assert.equal(answer.jsonrpc, '2.0')
  assert.equal(answer.id, 1)
  return answer
}

async function searchLinks(args, opts) {
  const { result } = await rpc('tools/call', { name: 'search_links', arguments: args }, opts)
  return result
}

const initialize = protocolVersion => rpc('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 'test', version: '0' } })

// Runs a test once per protocol era
const eras = (name, fn) => ['modern', 'legacy'].forEach(era => test(`${name} (${era})`, () => fn(era)))

test('initialize names the server and agrees on a protocol version', async () => {
  for (const version of LEGACY) {
    const { result } = await initialize(version)
    assert.equal(result.protocolVersion, version)
    assert.equal(result.serverInfo.name, SERVER_NAME)
    assert.equal(result.serverInfo.version, SERVER_VERSION)
    assert.deepEqual(result.capabilities, { tools: { listChanged: false } })
    assert.ok(result.instructions)
  }
  // A version this server does not know is answered with the newest one that has initialize
  assert.equal((await initialize('1999-01-01')).result.protocolVersion, LEGACY[0])
})

test('server/discover names the server and its protocol version', async () => {
  const { result } = await rpc('server/discover', {}, { era: 'modern' })
  assert.deepEqual(result.supportedVersions, [MODERN])
  assert.deepEqual(result.capabilities, { tools: { listChanged: false } })
  assert.ok(result.instructions)
  const { name, version } = result._meta['io.modelcontextprotocol/serverInfo']
  assert.deepEqual({ name, version }, { name: SERVER_NAME, version: SERVER_VERSION })
})

eras('lists its two tools, marked read-only', async era => {
  const { result } = await rpc('tools/list', {}, { era })
  assert.deepEqual(result.tools.map(t => t.name), ['search_links', 'search_mcp_servers'])
  assert.ok(result.tools.every(t => t.annotations.readOnlyHint === true && t.annotations.destructiveHint === false))
  const [tool] = result.tools
  assert.equal(tool.name, 'search_links')
  assert.deepEqual(tool.inputSchema.required, ['query'])
  assert.deepEqual([tool.inputSchema.properties.query.maxLength, tool.inputSchema.properties.limit.maximum], [200, 50])
  assert.deepEqual(tool.outputSchema.required, ['query', 'results'])
  assert.equal(tool.annotations.readOnlyHint, true)
  assert.equal(tool.annotations.destructiveHint, false)
})

eras('search_links finds what the page finds, with the same rules', async era => {
  const result = await searchLinks({ query: 'air force weather' }, { era })
  assert.equal(result.isError, false)
  assert.deepEqual(result.structuredContent.results, [{
    title: 'AFW-WEBS (Air Force Weather-Web Services)', url: 'https://weather.af.mil',
    category: 'WEATHER & TIME', official: true, summary: 'Forecasts and observations',
  }])
  assert.match(result.content[0].text, /https:\/\/weather\.af\.mil/)

  // Normalized and multi-word, URL and summary matching come from search-match.js
  const titles = async q => (await searchLinks({ query: q }, { era })).structuredContent.results.map(r => r.title)
  assert.deepEqual(await titles('afw webs'), ['AFW-WEBS (Air Force Weather-Web Services)'])
  assert.deepEqual(await titles('milsuite.mil'), ['milSuite'])
  assert.deepEqual(await titles('forecasts'), ['AFW-WEBS (Air Force Weather-Web Services)'])
})

eras('search_links hides deleted links and labels unofficial ones', async era => {
  assert.deepEqual((await searchLinks({ query: 'retired' }, { era })).structuredContent.results, [])

  const [cac] = (await searchLinks({ query: 'militarycac' }, { era })).structuredContent.results
  assert.equal(cac.category, 'UNOFFICIAL')
  assert.equal(cac.official, false)
})

eras('search_links honors limit, and says so when nothing matches', async era => {
  const many = Array.from({ length: 60 }, (_, i) => ({ title: `Travel Form ${i}`, link: 'https://dts.mil' }))
  const env = environment({ links: [{ category: 'OTHER', links: many }] })
  assert.equal((await searchLinks({ query: 'travel' }, { env, era })).structuredContent.results.length, 10)
  assert.equal((await searchLinks({ query: 'travel', limit: 3 }, { env, era })).structuredContent.results.length, 3)
  assert.equal((await searchLinks({ query: 'travel', limit: 50 }, { env, era })).structuredContent.results.length, 50)

  const none = await searchLinks({ query: 'nothing here' }, { era })
  assert.equal(none.isError, false)
  assert.deepEqual(none.structuredContent.results, [])
  assert.match(none.content[0].text, /No aflink\.us links match/)
})

eras('search_links says when it corrected the spelling', async era => {
  const result = await searchLinks({ query: 'forcasts' }, { era })
  assert.equal(result.structuredContent.results[0].title, 'AFW-WEBS (Air Force Weather-Web Services)')
  assert.match(result.content[0].text, /^No aflink\.us links match "forcasts"\. These match "forecasts":/)
})

eras('bad tool arguments come back as tool errors the model can read', async era => {
  for (const args of [{}, { query: '   ' }, { query: 'x'.repeat(201) }, { query: 'a', limit: 0 }, { query: 'a', limit: 51 }, { query: 'a', limit: 2.5 }]) {
    const result = await searchLinks(args, { era })
    assert.equal(result.isError, true, JSON.stringify(args))
    assert.ok(result.content[0].text)
  }
  const unknown = await rpc('tools/call', { name: 'delete_links', arguments: {} }, { era })
  assert.equal(unknown.error.code, -32602)
})

test('ping answers, and an unknown method is method-not-found', async () => {
  // 2026-07-28 has no ping, and sends method-not-found as a 404
  assert.deepEqual((await rpc('ping')).result, {})
  assert.equal((await rpc('resources/list', {})).error.code, -32601)
  assert.equal((await rpc('resources/list', {}, { era: 'modern', status: 404 })).error.code, -32601)
})

test('a subscription ends at once, since the server never sends a change', async () => {
  const { body, headers } = modern('subscriptions/listen', { notifications: { toolsListChanged: true } })
  const text = await (await post(body, { headers })).text()
  assert.match(text, /"notifications":\{\}/)
  assert.match(text, /"resultType":"complete"/)
})

test('notifications are accepted with 202 and no body', async () => {
  const res = await post({ jsonrpc: '2.0', method: 'notifications/initialized' })
  assert.equal(res.status, 202)
  assert.equal(await res.text(), '')
})

test('rejects what the Streamable HTTP transport does not allow', async () => {
  assert.equal((await post('{not json')).status, 400)
  assert.equal((await post({ id: 1, method: 'ping' })).status, 400)
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' },
    { headers: { 'mcp-protocol-version': '1999-01-01' } })).status, 400)

  // No server-to-client stream is offered
  const env = environment()
  const get = await env.worker.fetch(new Request('https://worker.dev/mcp', { headers: { accept: 'text/event-stream' } }), env)
  assert.equal(get.status, 405)
  // A browser asking the beta's own site for /mcp gets the page that lists MCP servers
  const page = { accept: 'text/html,application/xhtml+xml' }
  assert.equal((await env.worker.fetch(new Request('https://worker.dev/mcp', { headers: page }), env)).status, 405)
  const site = { ...env, ASSETS: { fetch: request => new Response(`page ${new URL(request.url).pathname}`) } }
  assert.equal(await (await env.worker.fetch(new Request('https://worker.dev/mcp', { headers: page }), site)).text(), 'page /mcp')
  assert.equal((await env.worker.fetch(new Request('https://worker.dev/mcp', { headers: { accept: 'text/event-stream' } }), site)).status, 405)
})

test('any web origin may call it; a non-web origin is refused', async () => {
  const ok = await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { headers: { origin: 'https://example.com' } })
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('access-control-allow-origin'), '*')

  const bad = await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { headers: { origin: 'null' } })
  assert.equal(bad.status, 403)

  const env = environment()
  const preflight = await env.worker.fetch(new Request('https://worker.dev/mcp', { method: 'OPTIONS' }), env)
  assert.equal(preflight.status, 204)
  const allowed = preflight.headers.get('access-control-allow-headers').split(', ')
  for (const name of ['content-type', ...Object.keys(modern('tools/call', { name: 'search_links' }).headers)]) {
    assert.ok(allowed.includes(name), name)
  }
})

// server.json is what the MCP Registry publishes; it has to describe this worker
test('server.json matches the server it registers', () => {
  const server = JSON.parse(fs.readFileSync(new URL('../server.json', import.meta.url)))
  assert.equal(server.name, SERVER_NAME)
  assert.equal(server.version, SERVER_VERSION)
  assert.ok(server.description.length <= 100, 'the Registry caps description at 100 characters')

  // The remote is the custom domain the worker's wrangler.jsonc attaches
  const wrangler = fs.readFileSync(new URL('../search_worker/wrangler.jsonc', import.meta.url), 'utf8')
  const domain = wrangler.match(/"pattern":\s*"([^"]+)",\s*"custom_domain":\s*true/)[1]
  assert.deepEqual(server.remotes, [{ type: 'streamable-http', url: `https://${domain}/mcp` }])
  // ...on the domain the name claims, which is what the Registry verifies
  const [namespace] = server.name.split('/')
  const apex = namespace.split('.').reverse().join('.')
  assert.ok(domain === apex || domain.endsWith('.' + apex), `${domain} is not under ${apex}`)
  assert.equal(server.websiteUrl, `https://${apex}`)

  // One host for everything the worker serves: suggestions, submissions, MCP
  const updater = fs.readFileSync(new URL('../updater.js', import.meta.url), 'utf8')
  assert.equal(new URL(updater.match(/suggestedURL: "(https:[^"]+)"/)[1].replace('{searchTerms}', 'x')).host, domain)
  const getlinks = fs.readFileSync(new URL('../getlinks.js', import.meta.url), 'utf8')
  assert.equal(new URL(getlinks.match(/const SUBMIT_URL = '([^']+)'/)[1]).host, domain)
  const sync = fs.readFileSync(new URL('../.github/workflows/portal_sync.yml', import.meta.url), 'utf8')
  assert.equal(new URL(sync.match(/WORKER: (\S+)/)[1]).host, domain)
})

// The Registry checks https://aflink.us/.well-known/mcp-registry-auth for the
// public key that signs the publish; the Pages upload skips dot-folders
// unless told, so the build has to carry it through.
const proof = new URL('../src/.well-known/mcp-registry-auth', import.meta.url)

test('the registry proof file is a well-formed MCP key record', { skip: fs.existsSync(proof) ? false : 'no key yet' }, () => {
  const record = fs.readFileSync(proof, 'utf8').trim()
  const m = record.match(/^v=MCPv1; k=ed25519; p=([A-Za-z0-9+/]+=*)$/)
  assert.ok(m, `unexpected record: ${record}`)
  assert.equal(Buffer.from(m[1], 'base64').length, 32, 'an Ed25519 public key is 32 bytes')
})

test('the site build serves /.well-known/', () => {
  const build = fs.readFileSync(new URL('../.github/workflows/build.yml', import.meta.url), 'utf8')
  assert.match(build, /uses: actions\/upload-pages-artifact@.+\n\s+with:\n(?:\s+path: .*\n)?\s+include-hidden-files: true/)
  const site = ['_site', 'docs'].map(d => new URL(`../${d}/`, import.meta.url)).find(u => fs.existsSync(u))
  if (site && fs.existsSync(proof)) {
    assert.equal(fs.readFileSync(new URL('.well-known/mcp-registry-auth', site), 'utf8'), fs.readFileSync(proof, 'utf8'))
  }
})

// Discovery (MCP Server Cards, SEP-2127): aflink.us/.well-known/ai-catalog.json
// holds the server's card inline
test('the AI catalog holds a server card that says what server.json and the server say', async () => {
  const catalog = readJson('../src/.well-known/ai-catalog.json')
  const { name, version, title, description, websiteUrl, repository, remotes } = readJson('../server.json')
  const [namespace, short] = name.split('/')
  assert.deepEqual(catalog, {
    specVersion: '1.0',
    entries: [{
      identifier: `urn:air:${namespace.split('.').reverse().join('.')}:mcp:${short}`,
      type: 'application/mcp-server-card+json',
      data: {
        $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
        name, version, title, description, websiteUrl, repository,
        remotes: remotes.map(r => ({ ...r, supportedProtocolVersions: [MODERN, ...LEGACY] })),
      },
    }],
  })
  const site = ['_site', 'docs'].map(d => new URL(`../${d}/`, import.meta.url)).find(u => fs.existsSync(u))
  if (site) {
    assert.deepEqual(JSON.parse(fs.readFileSync(new URL('.well-known/ai-catalog.json', site))), catalog)
  }
})

test('null params are refused with a JSON-RPC error, not thrown', async () => {
  const res = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: null })
  assert.equal(res.status, 400)
  assert.ok((await message(res)).error.code)
})

test('a batch, which 2025-03-26 clients may send, is answered', async () => {
  const { result } = await message(await post([{ jsonrpc: '2.0', id: 1, method: 'ping' }]))
  assert.deepEqual(result, {})
})

test('a batch gets one search, so a small request cannot ask for a lot of work', async () => {
  const call = id => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'search_links', arguments: { query: 'mypay' } } })
  const text = await (await post([1, 2, 3].map(call))).text()
  assert.equal(text.match(/"structuredContent"/g).length, 1)
  assert.equal(text.match(/one search per request/g).length, 2)
})

test('a body over 64 KB is refused', async () => {
  const { body, headers } = modern('tools/call', { name: 'search_links', arguments: { query: 'x'.repeat(64 * 1024) } })
  assert.equal((await post(body, { headers })).status, 413)
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(64 * 1024) } })).status, 413)
})
