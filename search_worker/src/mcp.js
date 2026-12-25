// aflink as a Model Context Protocol (MCP) server with two read-only tools.
// `search_links` searches the same links the aflink.us page lists, with the
// same matching rules; `search_mcp_servers` searches the /mcp-servers page. Listed in the MCP Registry as
// us.aflink/search (see server.json in the repository root), served at
// https://api.aflink.us/mcp.
//
// The official SDK speaks the protocol, 2026-07-28 and the earlier versions
// alike, over stateless Streamable HTTP at POST /mcp. There is no
// authentication because there is nothing private here — the tool returns
// what https://aflink.us/links.json already publishes, and nothing it does can
// change the site.
import { createMcpHandler, fromJsonSchema, McpServer } from '@modelcontextprotocol/server'
import '../../src/includes/js/search-match.js'
import directory from '../../src/mcp_servers.json' with { type: 'json' }

const { UNOFFICIAL_CATEGORY, parseQuery, prepareLink, matchPrepared } = globalThis.AflinkSearch

export const SERVER_NAME = 'us.aflink/search'
// Keep in step with "version" in server.json and in
// src/.well-known/ai-catalog.json (test/mcp-server.test.js checks)
export const SERVER_VERSION = '1.1.0'

const MAX_QUERY_LENGTH = 200
const DEFAULT_LIMIT = 10
const MAX_LIMIT = 50
const MAX_BODY_BYTES = 64 * 1024

const INSTRUCTIONS =
  'aflink (https://aflink.us) is an unofficial, public mirror of the U.S. Air Force portal quick links, ' +
  'plus community-submitted links and a clearly labeled unofficial section. Use search_links to find the ' +
  'URL for an Air Force or DoD website or tool by name, acronym or purpose. Results are links only: most ' +
  'official sites still require a CAC or other DoD login, which this server neither has nor needs. Use ' +
  'search_mcp_servers to find other MCP servers useful to service members and veterans. Those are run by ' +
  'third parties: never send them controlled unclassified information (CUI) or personal data.'

const SEARCH_TOOL = {
  title: 'Search AF links',
  description:
    'Search aflink.us for Air Force and DoD websites by name, acronym, URL, category or purpose ' +
    '(for example "mypay", "travel voucher", "leave"). Every word must match; when nothing does, small misspellings are corrected. Returns each link\'s ' +
    'title, URL and category, best matches (title matches) first. Links in the UNOFFICIAL category ' +
    'are third-party sites, not run by the Air Force. milOnly marks a link said to open only from a ' +
    'government (.mil) network.',
  inputSchema: fromJsonSchema({
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'Words to search for, as you would type them into the aflink.us search box.',
        minLength: 1,
        maxLength: MAX_QUERY_LENGTH,
      },
      limit: {
        type: 'integer',
        description: `Most results to return (default ${DEFAULT_LIMIT}, at most ${MAX_LIMIT}).`,
        minimum: 1,
        maximum: MAX_LIMIT,
      },
    },
    required: ['query'],
    additionalProperties: false,
  }),
  outputSchema: fromJsonSchema({
    type: 'object',
    properties: {
      query: { type: 'string' },
      results: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            url: { type: 'string' },
            category: { type: 'string' },
            official: { type: 'boolean', description: 'false for links in the UNOFFICIAL (third-party) section' },
            summary: { type: 'string' },
            tags: { type: 'array', items: { type: 'string' }, description: 'who it is for: dod-wide, guard-reserve, civilian, space-force' },
            access: { type: 'string', description: 'open: no CAC needed; government: expect a CAC or other government sign-in. Absent when not noted' },
            unconfirmed: { type: 'boolean', description: 'true when nobody has checked the address yet' },
            milOnly: { type: 'boolean', description: 'true when the link is marked as opening only from a government (.mil) network; unverified' },
          },
          required: ['title', 'url', 'category', 'official'],
        },
      },
    },
    required: ['query', 'results'],
  }),
  annotations: {
    title: 'Search AF links',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
}

const SERVERS_TOOL = {
  title: 'Search MCP servers',
  description:
    'Search the directory of MCP servers useful to U.S. service members, veterans and defense work ' +
    '(https://aflink.us/mcp-servers), by name, purpose, operator or data source. With no query, returns them all. ' +
    'Nearly all are run by third parties, not the government: never send them CUI or personal data.',
  inputSchema: fromJsonSchema({
    type: 'object',
    properties: { query: { type: 'string', description: 'Words to search for; every word must match.', maxLength: MAX_QUERY_LENGTH } },
    additionalProperties: false,
  }),
  outputSchema: fromJsonSchema({
    type: 'object',
    properties: {
      servers: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            what: { type: 'string' },
            operator: { type: 'string' },
            url: { type: 'string' },
            endpoint: { type: 'string', description: 'hosted address; absent for a server you install yourself' },
            source: { type: 'string', description: 'where its data comes from' },
            registry: { type: 'string', description: 'its name in the official MCP Registry; absent if it is not there' },
            official: { type: 'boolean', description: 'true only for a server run by the U.S. government' },
            milOnly: { type: 'boolean', description: 'true when it opens only from a .mil network' },
          },
          required: ['name', 'what', 'operator', 'url', 'official'],
        },
      },
    },
    required: ['servers'],
  }),
  annotations: { title: 'Search MCP servers', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}

const servers = directory.servers.map(({ group, ...server }) => ({
  server: { official: false, ...server },
  prepared: prepareLink({ title: server.name, url: server.url, category: directory.groups[group], summary: server.what, description: `${server.operator} ${server.source}` }),
}))

function searchServers({ query = '' }) {
  const words = parseQuery(query)
  const found = servers.map(s => ({ ...s, ...matchPrepared(s.prepared, words) })).filter(s => s.matched)
    .sort((a, b) => b.score - a.score).map(s => s.server)
  const text = found.length
    ? found.map(s => `${s.name} (${s.official ? 'official' : 'third party'}, run by ${s.operator})\n${s.what}\n${s.endpoint ?? `Install from ${s.url}`}`).join('\n\n')
    : `No listed MCP servers match "${query}".`
  return { content: [{ type: 'text', text }], structuredContent: { servers: found }, isError: false }
}

// Any web page may call this server: it is public, read-only and takes no
// credentials, so a cross-site request can learn nothing the page could not
// fetch from links.json itself. The Origin check the spec requires (against
// DNS rebinding, a risk to servers on localhost) therefore only turns away
// origins that are not real web origins, such as "null" from a sandboxed frame.
function originAllowed(origin) {
  if (origin == null) return true
  try {
    const { protocol } = new URL(origin)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  // mcp-method and mcp-name come with every 2026-07-28 request, the last two
  // from older clients
  'access-control-allow-headers': 'content-type, accept, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id, last-event-id',
  'access-control-expose-headers': 'mcp-protocol-version',
  'access-control-max-age': '86400',
}

// `search(term, max)` comes from index.js, so the tool answers from exactly the
// list and ranking the address-bar suggestions use.
export function createMcp({ search }) {
  // Runs once per HTTP request; an older client's batch can hold many calls
  const handler = createMcpHandler(() => {
    let searches = 0
    const server = new McpServer(
      { name: SERVER_NAME, title: 'aflink', version: SERVER_VERSION, websiteUrl: 'https://aflink.us' },
      { instructions: INSTRUCTIONS, capabilities: { tools: { listChanged: false } } },
    )
    server.registerTool('search_links', SEARCH_TOOL, args =>
      ++searches > 1 ? toolError('one search per request') : searchLinks(args, search))
    server.registerTool('search_mcp_servers', SERVERS_TOOL, args =>
      ++searches > 1 ? toolError('one search per request') : searchServers(args))
    return server
  }, { maxRequestBodySize: MAX_BODY_BYTES })

  return async function handleMcp(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS })
    }
    if (!originAllowed(request.headers.get('origin'))) {
      return new Response('Origin not allowed', { status: 403, headers: CORS })
    }
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405, headers: { allow: 'POST, OPTIONS', ...CORS } })
    }
    const answer = await handler.fetch(request)
    if (answer.status >= 500) console.error('MCP request failed', answer.status)
    const response = new Response(answer.body, answer)
    for (const [name, value] of Object.entries(CORS)) response.headers.set(name, value)
    return response
  }
}

const toolError = text => ({ content: [{ type: 'text', text }], isError: true })

// The SDK has checked the arguments against the tool's input schema
function searchLinks({ query: raw, limit = DEFAULT_LIMIT }, search) {
  const query = raw.trim()
  if (!query) return toolError('query must not be blank')

  const { results: found, fixed } = search(query, limit)
  const results = found.map(link => ({
    title: link.title,
    url: link.link,
    category: link.cat,
    official: link.cat !== UNOFFICIAL_CATEGORY,
    ...(link.summary ? { summary: link.summary } : {}),
    ...(link.tags?.length ? { tags: link.tags } : {}),
    ...(link.access ? { access: link.access } : {}),
    ...(link.unconfirmed ? { unconfirmed: true } : {}),
    ...(link.milOnly ? { milOnly: true } : {}),
  }))

  const text = results.length
    ? (fixed ? `No aflink.us links match "${query}". These match "${fixed}":\n\n` : '') + results.map(r => `${r.title} [${r.category}]${r.milOnly ? ' (.mil network only)' : ''}\n${r.url}${r.summary ? '\n' + r.summary : ''}`).join('\n\n')
    : `No aflink.us links match "${query}". Try fewer or different words, or an acronym.`

  return { content: [{ type: 'text', text }], structuredContent: { query, results }, isError: false }
}
