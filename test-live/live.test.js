// The live site and the search worker as a visitor's browser meets them:
// Cloudflare sits in front of both and changes the pages on the way out, so
// the tests on the built files cannot see all that breaks here.
import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const SITE = process.env.SITE_URL || 'https://aflink.us'
// Browsers that added aflink before November 2026 still ask the second one
const SUGGEST = ['https://api.aflink.us/search/{searchTerms}', 'https://aflink-autocomplete.aswang.workers.dev/search/{searchTerms}']

test('search works, and ?q= fills the box', async () => {
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext()
    // Not a visitor: keep Google Analytics out, by its own address or through Cloudflare
    await context.route(/googletagmanager\.com|google-analytics\.com|\/cdn-cgi\/zaraz\//, route => route.abort())
    const page = await context.newPage()
    await page.goto(`${SITE}/?q=mypay`)
    const top = page.locator('#search-results .main-link').first()
    await top.filter({ hasText: /mypay/i }).waitFor()
    assert.equal(await page.locator('#search-form').inputValue(), 'mypay')
    await page.locator('#search-form').fill('travel')
    await top.filter({ hasText: /travel/i }).waitFor()
  } finally {
    await browser.close()
  }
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
