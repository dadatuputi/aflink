// What only the beta build has, on the current look (designs.test.js has the redesigns): suggestions, broken-link reports and search
// signals. The worker's side is in test/feedback.test.js.
import assert from 'node:assert/strict'
import AxeBuilder from '@axe-core/playwright'

import { onPage } from './site.js'

const beta = { dir: '_beta', path: null }

// Opens a page with the worker and Turnstile played by the test; returns what
// the page sent
async function open (page, site, path, answer = { ok: true, message: 'Thank you.' }) {
  const sent = []
  await page.route('**/feedback/*', route => {
    sent.push({ to: new URL(route.request().url()).pathname, body: JSON.parse(route.request().postData()) })
    return route.fulfill({ status: answer.ok ? 200 : 400, json: answer })
  })
  await page.route('https://challenges.cloudflare.com/**', route => route.fulfill({
    contentType: 'text/javascript',
    body: 'window.turnstile = { render: () => 1, getResponse: () => "token", reset () {} }; showTurnstile()',
  }))
  await page.goto(site.url + path)
  return sent
}
const leave = page => page.evaluate(() => {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
})
const settled = page => page.waitForTimeout(1400)

for (const path of ['/old/', '/suggest/']) {
  for (const colorScheme of ['light', 'dark']) {
    onPage(`beta ${path} ${colorScheme}: fits a phone, no error, no WCAG violation`, { ...beta, colorScheme, viewport: { width: 320, height: 700 } }, async (page, site) => {
      const errors = []
      page.on('pageerror', e => errors.push(e.message))
      await open(page, site, path)
      assert.deepEqual(errors, [])
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
      assert.deepEqual((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations.map(v => v.id), [])
    })
  }
}

onPage('beta: hidden from search engines, and sends nothing to Google Analytics', beta, async (page, site) => {
  const google = []
  page.on('request', r => { if (/google/.test(r.url())) google.push(r.url()) })
  await open(page, site, '/old/')
  assert.match(await page.locator('meta[name=robots]').getAttribute('content'), /noindex/)
  assert.deepEqual(google, [])
})

onPage('beta: a search that finds nothing leads to a filled-in suggestion', beta, async (page, site) => {
  const sent = await open(page, site, '/old/')
  await page.locator('#search-form').fill('zzqx nothing')
  await page.locator('#suggest-missing').click()
  assert.equal(await page.locator('#title').inputValue(), 'zzqx nothing')
  await page.locator('#url').fill('https://new.af.mil')
  // Everyone in the DoD stands alone: it clears the others, and another clears it
  await page.getByLabel('Space Force').check()
  await page.getByLabel(/Everyone in the DoD/).check()
  assert.equal(await page.getByLabel('Space Force').isChecked(), false)
  await page.getByLabel('Civilians').check()
  assert.equal(await page.getByLabel(/Everyone in the DoD/).isChecked(), false)
  await page.getByLabel(/Everyone in the DoD/).check()
  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByText('Thank you.').waitFor()
  const { body } = sent.find(s => s.to === '/feedback/suggest')
  assert.deepEqual([body.kind, body.title, body.url, body.tags, body.token], ['add', 'zzqx nothing', 'https://new.af.mil', ['dod-wide'], 'token'])
})

onPage('beta: 🗑️ opens the form on that link, and an error keeps what was typed', beta, async (page, site) => {
  const sent = await open(page, site, '/old/', { ok: false, error: 'Say what should change.' })
  const row = page.locator('#link-list .link-container').first()
  const link = row.locator('.main-link')
  const [id, title, href] = [await link.getAttribute('data-content-id'), await link.textContent(), await row.locator('.override-delete').getAttribute('href')]
  await page.goto(site.url + href)
  assert.equal(await page.locator('#kind').inputValue(), 'remove')
  assert.equal(await page.locator('#current strong').textContent(), title.trim())
  await page.locator('#note').fill('It is gone')
  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByText('Say what should change.').waitFor()
  assert.equal(await page.locator('#note').inputValue(), 'It is gone')
  assert.equal(sent.find(s => s.to === '/feedback/suggest').body.match, id)
})

onPage('beta: a link is reported broken once', beta, async (page, site) => {
  const sent = await open(page, site, '/old/')
  const id = await page.locator('#link-list .main-link').first().getAttribute('data-content-id')
  await page.locator('.summary-more').first().click()
  await page.locator('.report-button').click()
  await page.getByText('We will check this link').waitFor()
  assert.equal(await page.locator('.report-button').isDisabled(), true)
  assert.deepEqual(sent, [{ to: '/feedback/report', body: { match: id } }])
})

onPage('beta: leaving sends one summary of the searches, scrubbed', beta, async (page, site) => {
  const sent = await open(page, site, '/old/')
  for (const query of ['zzqx', 'someone@example.com', 'mypay']) {
    await page.locator('#search-form').pressSequentially(query)
    await settled(page)
    await page.locator('#search-form').fill('')
  }
  await leave(page)
  await leave(page)
  await page.waitForTimeout(200)
  assert.equal(sent.length, 1)
  const { searches, count, clicked } = sent[0].body
  assert.deepEqual(searches.map(s => s.q), ['zzqx', null, 'mypay'])
  assert.equal(searches[0].n, 0)
  assert.ok(searches[2].n > 0)
  assert.deepEqual([count, clicked], [3, false])
})

onPage('beta: scrolling without a search counts too', beta, async (page, site) => {
  const sent = await open(page, site, '/old/')
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2))
  await page.waitForTimeout(500)
  await leave(page)
  await page.waitForTimeout(200)
  assert.equal(sent.length, 1)
  assert.ok(sent[0].body.scrolled > 20)
  assert.ok(sent[0].body.categories.length > 0)
})

onPage('beta: a visit that did nothing, or asks not to be tracked, sends nothing', beta, async (page, site) => {
  const sent = await open(page, site, '/old/')
  await leave(page)
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { value: true }))
  await page.reload()
  await page.locator('#search-form').fill('mypay')
  await settled(page)
  await leave(page)
  await page.waitForTimeout(200)
  assert.deepEqual(sent, [])
})

onPage('beta tutorial: adds the search of the site it is on', beta, async (page, site) => {
  await page.goto(site.url + '/tutorial/')
  const steps = (await page.locator('ol').allTextContents()).join(' ')
  const osdd = await page.evaluate(async () => (await fetch('/osdd.xml')).text())
  const name = osdd.match(/<ShortName>(.*?)</)[1]
  const url = osdd.match(/rel="self" template="(.*?)"/)[1]
  assert.ok(steps.includes(`Visit ${new URL(url).origin}`) && steps.includes(`'${name}'`), steps)
})
