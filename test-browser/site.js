// Serves the built page (_site, from `npm run dev:build`) and opens it in each browser
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { chromium, firefox, webkit } from 'playwright'

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' }

// BROWSERS=webkit runs a test in Safari's engine instead
const ENGINES = { chromium, firefox, webkit }
export const BROWSERS = (process.env.BROWSERS || 'chromium,firefox').split(',').map(name => [name, ENGINES[name]])

// A Cloudflare _headers file, as { path: [[name, value]] }
function readHeaders (file) {
  const headers = {}
  let at
  for (const line of fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []) {
    const [, name, value] = line.match(/^\s+(.+?): (.+)$/) || []
    if (name) at.push([name, value])
    else at = headers[line] = []
  }
  return headers
}

export function serveSite (dir = '_site') {
  assert.ok(fs.existsSync(path.join(dir, 'index.html')), 'run `npm run dev:build` first (`npm run beta:build` for _beta)')
  const root = path.resolve(dir)
  const changed = {}   // path: body, for a page that changes while a test runs
  const requests = []
  const ownHeaders = readHeaders(path.join(root, '_headers'))
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x')
    requests.push({ url: req.url, headers: req.headers })
    for (const [name, value] of ownHeaders[pathname] || []) res.setHeader(name, value)
    let file = path.join(root, decodeURIComponent(pathname))
    if (!file.startsWith(root)) { res.statusCode = 403; return res.end() }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html')
    const now = changed[pathname]
    if (now) { res.setHeader('Content-Type', TYPES['.html']); return res.end(now) }
    // The worker's part of the beta, with nothing counted yet
    if (req.url === '/feedback/votes') { res.setHeader('Content-Type', TYPES['.json']); return res.end('{"ok":true,"servers":{},"links":{}}') }
    if (!fs.existsSync(file)) { res.statusCode = 404; return res.end() }
    if (TYPES[path.extname(file)]) res.setHeader('Content-Type', TYPES[path.extname(file)])
    // Like Cloudflare, which has a browser check its copy on each visit
    const etag = `"${fs.statSync(file).mtimeMs}"`
    res.setHeader('ETag', etag)
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
    if (req.headers['if-none-match'] === etag) { res.statusCode = 304; return res.end() }
    res.end(fs.readFileSync(file))
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, changed, requests, close: () => { server.closeAllConnections(); server.close() } })))
}

// Runs fn(page, site) in each browser. `path` is the page to open first (null
// for none), `dir` the build to serve, `launch` holds launch options by browser name; the other options
// are Playwright context options.
export function onPage (label, { path: start = '/', dir, launch = {}, ...contextOptions }, fn) {
  for (const [name, type] of BROWSERS) {
    test(`${name}: ${label}`, async () => {
      const browser = await type.launch(launch[name])
      const site = await serveSite(dir)
      try {
        // Playwright can't answer for a site in WebKit once a service worker runs
        const context = await browser.newContext({ ...(name === 'webkit' && { serviceWorkers: 'block' }), ...contextOptions })
        // Google Analytics never hears from a test
        await context.route(/googletagmanager\.com|google-analytics\.com/, route => route.fulfill({ contentType: 'text/javascript', body: '' }))
        const page = await context.newPage()
        if (start !== null) await page.goto(site.url + start)
        await fn(page, site)
      } finally {
        await browser.close()
        site.close()
      }
    })
  }
}
