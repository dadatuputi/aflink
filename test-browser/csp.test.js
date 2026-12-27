// The Content-Security-Policy (scripts/csp.js) blocks what the site does not
// use and nothing that it does.
import assert from 'node:assert/strict'
import fs from 'node:fs'

import { onPage } from './site.js'

// Collects what the policy blocks, on every page opened from here on
const watchViolations = page => page.addInitScript(() => {
  window.blocked = []
  document.addEventListener('securitypolicyviolation', e => window.blocked.push(`${e.effectiveDirective} ${e.blockedURI}`))
})
const blocked = page => page.evaluate(() => window.blocked)

for (const path of ['/', '/tutorial/', '/changes/', '/access/', '/mcp-servers/', '/overrides/', '/analytics/']) {
  onPage(`${path} works within its policy, service worker included`, { path: null, viewport: { width: 390, height: 844 } }, async (page, site) => {
    await watchViolations(page)
    await page.goto(site.url + path)
    assert.match(await page.content(), /<meta charset="utf-8"><meta http-equiv="Content-Security-Policy"/)
    await page.locator('.navbar-toggler').click()
    await page.locator('[data-theme-choice=dark]').click()
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
    if (path === '/') {
      await page.locator('#search-form').fill('mypay')
      await page.locator('#search-results .summary-more').first().click()
      await page.locator('#detail-modal').waitFor()
    }
    await page.evaluate(() => navigator.serviceWorker.ready)
    assert.deepEqual(await blocked(page), [])
  })
}

onPage('an injected script, form or request to another site is blocked', { path: null }, async (page, site) => {
  await watchViolations(page)
  site.changed['/'] = fs.readFileSync('_site/index.html', 'utf8') + '<img src="/missing" onerror="window.ran = true"><script>window.ran = true</script>'
  await page.goto(site.url)
  await page.evaluate(async () => {
    const form = document.createElement('form')
    form.action = 'https://example.com/'
    document.body.append(form)
    // Firefox throws when the policy blocks this
    try { form.submit() } catch {}
    await fetch('https://example.com/').catch(() => {})
  })
  await page.waitForFunction(() => window.blocked.length >= 4)
  assert.equal(await page.evaluate(() => window.ran), undefined)
  assert.deepEqual([...new Set((await blocked(page)).map(b => b.split(' ')[0]))].sort(), ['connect-src', 'form-action', 'script-src-attr', 'script-src-elem'])
})

onPage('text cannot become HTML or code, nor load a script from elsewhere', {}, async page => {
  const ran = await page.evaluate(() => {
    if (!window.trustedTypes) return []
    const script = document.createElement('script')
    const tries = {
      html: () => { document.createElement('div').innerHTML = '<b>x</b>' },
      code: () => { script.textContent = 'window.ran = true' },
      elsewhere: () => { script.src = 'https://example.com/x.js' },
      ours: () => { script.src = '/links.json' },
      policy: () => trustedTypes.createPolicy('own', {}),
    }
    return Object.keys(tries).filter(name => { try { tries[name](); return true } catch { return false } })
  })
  assert.deepEqual(ran, [])
})

onPage('Google Analytics loads and reports', { path: null }, async (page, site) => {
  const received = []
  await page.context().route(/google-analytics\.com|\.google\.com/, route => {
    received.push(new URL(route.request().url()).hostname)
    return route.fulfill({ contentType: 'image/gif', body: '' })
  })
  // Stands in for gtag.js: reports the ways the real one does
  await page.context().route(/googletagmanager\.com/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `fetch('https://region1.google-analytics.com/g/collect', { method: 'POST', mode: 'no-cors' });
      navigator.sendBeacon('https://analytics.google.com/g/collect');
      new Image().src = 'https://www.google-analytics.com/g/collect';`,
  }))
  await watchViolations(page)
  await page.goto(site.url)
  for (let i = 0; i < 50 && received.length < 3; i++) await page.waitForTimeout(100)
  assert.deepEqual(received.sort(), ['analytics.google.com', 'region1.google-analytics.com', 'www.google-analytics.com'])
  assert.deepEqual(await blocked(page), [])
})
