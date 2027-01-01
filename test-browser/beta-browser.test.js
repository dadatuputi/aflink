// The beta's use of newer browser features: one cached homepage for every
// search, navigation preload and WebMCP
import assert from 'node:assert/strict'

import { onPage } from './site.js'

const beta = { dir: '_beta', path: null }

onPage('each search checks the one copy of the homepage, while the service worker starts', beta, async (page, site) => {
  // Playwright turns the browser's cache off while it answers for any site
  await page.context().unrouteAll()
  await page.goto(site.url)
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  await page.evaluate(async () => {
    const { navigationPreload } = await navigator.serviceWorker.ready
    while (!(await navigationPreload.getState()).enabled) await new Promise(resolve => setTimeout(resolve, 20))
  })
  site.requests.length = 0
  for (const search of ['?q=mypay', '?q=leave&view=open']) {
    await page.goto(site.url + '/' + search)
    assert.equal(await page.evaluate(() => location.search), search)
    assert.ok(await page.locator('#hits .hit').count())
  }
  const pages = site.requests.filter(({ headers }) => headers['sec-fetch-mode'] === 'navigate')
  assert.equal(pages.length, 2)
  assert.ok(pages.every(({ headers }) => headers['if-none-match'] && headers['service-worker-navigation-preload']))
})

onPage('an assistant can search through WebMCP, on the page', { ...beta, launch: { chromium: { args: ['--enable-features=WebMCP'] } } }, async (page, site) => {
  await page.goto(site.url + '/?in=saved')
  // Only Chrome has it so far
  if (page.context().browser().browserType().name() !== 'chromium') return
  const search = query => page.evaluate(async query => {
    const [tool] = await document.modelContext.getTools()
    const answer = await document.modelContext.executeTool(tool, { query })
    return typeof answer === 'string' ? JSON.parse(answer) : answer
  }, query)
  const { results } = await search('mypay')
  assert.match(results[0].title, /^myPay/)
  assert.match(results[0].url, /^https:\/\/mypay\.dfas\.mil/)
  assert.equal(await page.locator('#q').inputValue(), 'mypay')
  assert.ok(await page.locator('#hits .hit').first().isVisible())
  assert.deepEqual((await search('zzqqxx')).results, [])
})
