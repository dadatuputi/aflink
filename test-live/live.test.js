// The live site and the search worker as a visitor's browser meets them:
// Cloudflare sits in front of both and changes the pages on the way out, so
// the tests on the built files cannot see all that breaks here.
import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { execSync } from 'node:child_process'
import fs from 'node:fs'

// One-off, not for merging: that branch's pages with Google's real tag
execSync('git fetch -q --depth 1 origin claude/live-web-features-179861911221990 && rm -rf _new && git worktree prune && git worktree add -q --detach _new FETCH_HEAD && ln -s ../node_modules _new/node_modules && cd _new && npm run dev:build', { stdio: 'inherit' })

const SITE = process.env.SITE_URL || 'https://aflink.us'
// Browsers that added aflink before November 2026 still ask the second one
const SUGGEST = ['https://api.aflink.us/search/{searchTerms}', 'https://aflink-autocomplete.aswang.workers.dev/search/{searchTerms}']

// Opens a page of the live site and runs fn(page, reports). `reports` lists the
// events the page has for Google Analytics; none is sent, because this is not a
// visitor.
function onLivePage (label, path, fn) {
  test(label, async () => {
    const browser = await chromium.launch()
    try {
      const context = await browser.newContext()
      const reports = []
      // Cloudflare's tag gateway adds a second copy of the tag, which reports
      // through the site's address, so a report is known by the tag's id
      await context.route(url => url.searchParams.has('tid') || /(^|\.)google-analytics\.com$/.test(url.hostname), route => {
        const request = route.request()
        const { searchParams } = new URL(request.url())
        // An event is named in the address, or several in the body, one to a line
        for (const event of [searchParams, ...(request.postData() ?? '').split('\n').map(line => new URLSearchParams(line))]) {
          if (event.has('en')) reports.push(event.get('en'))
        }
        // The tag sends a report that fails a second time, so each one gets the usual answer
        return route.fulfill({ status: 204 })
      })
      let served = 0
      await context.route(url => url.origin === SITE && /\/$/.test(url.pathname), (route, req) => req.resourceType() === 'document'
        ? (served++, route.fulfill({ contentType: 'text/html', body: fs.readFileSync('_new/_site' + new URL(req.url()).pathname + 'index.html', 'utf8') }))
        : route.continue())
      const page = await context.newPage()
      const violations = []
      page.on('console', m => { if (/trusted|security|policy/i.test(m.text())) violations.push(m.text()) })
      page.on('pageerror', e => violations.push(String(e)))
      await page.goto(SITE + path)
      await fn(page, reports)
      console.log('ONEOFF', label, JSON.stringify({ served, reports, violations, trustedTypes: /trusted-types default/.test(await page.content()), tag: await page.evaluate(() => typeof window.google_tag_manager) }))
    } finally {
      await browser.close()
    }
  })
}

onLivePage('search works, and ?q= fills the box', '/?q=mypay', async page => {
  const top = page.locator('#search-results .main-link').first()
  await top.filter({ hasText: /mypay/i }).waitFor()
  assert.equal(await page.locator('#search-form').inputValue(), 'mypay')
  await page.locator('#search-form').fill('travel')
  await top.filter({ hasText: /travel/i }).waitFor()
})

for (const path of ['/', '/tutorial/', '/overrides/', '/analytics/']) {
  onLivePage(`${path} runs its scripts and counts one page view`, path, async (page, reports) => {
    await page.locator('[data-theme-choice=dark]').click()
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
    // Long enough for a second count to show
    await page.waitForTimeout(8000)
    assert.deepEqual(reports.filter(event => event === 'page_view'), ['page_view'])
  })
}

onLivePage('typing a search adds no page views', '/', async (page, reports) => {
  await page.locator('#search-form').pressSequentially('travel voucher', { delay: 150 })
  await page.waitForTimeout(8000)
  assert.deepEqual(reports.filter(event => event === 'page_view'), ['page_view'], reports.join())
})

onLivePage('a link click is counted once', '/?q=mypay', async (page, reports) => {
  await page.evaluate(() => document.addEventListener('click', event => event.preventDefault()))
  await page.locator('#search-results .main-link').first().click()
  await page.waitForTimeout(8000)
  assert.deepEqual(reports.filter(event => event === 'link_click'), ['link_click'], reports.join())
})

test('the site gives browsers the first suggestion address', async () => {
  const osdd = await (await fetch(`${SITE}/osdd.xml`)).text()
  assert.ok(osdd.includes(`rel="suggestions" template="${SUGGEST[0]}"`), osdd.slice(-600))
})

for (const template of SUGGEST) {
  test(`suggestions from ${new URL(template).host}`, async () => {
    const res = await fetch(template.replace('{searchTerms}', 'mypay'), { signal: AbortSignal.timeout(20_000) })
    assert.equal(res.status, 200)
    const [term, suggestions] = await res.json()
    assert.equal(term, 'mypay')
    assert.match(suggestions[0], /mypay/i)
  })
}

test('the MCP server answers a search', async () => {
  const res = await fetch('https://api.aflink.us/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_links', arguments: { query: 'mypay' } } }),
    signal: AbortSignal.timeout(20_000),
  })
  const body = await res.text()
  assert.equal(res.status, 200, body)
  // The answer comes as JSON or as one server-sent event
  const { result } = JSON.parse(body.match(/^data: (.*)$/m)?.[1] ?? body)
  assert.match(result.structuredContent.results[0].title, /mypay/i)
})
