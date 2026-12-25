// The three redesigns the beta compares: one set of features, checked in each
import assert from 'node:assert/strict'
import AxeBuilder from '@axe-core/playwright'

import { onPage } from './site.js'

const DESIGNS = { tasks: '/', tabs: '/tabs/', sheet: '/sheet/' }
const beta = { dir: '_beta', path: null }

async function open (page, site, path) {
  const sent = []
  await page.route('**/feedback/*', route => {
    sent.push({ to: new URL(route.request().url()).pathname, body: JSON.parse(route.request().postData()) })
    return route.fulfill({ json: { ok: true } })
  })
  // Sites that are followed answer here
  await page.route(url => url.hostname !== '127.0.0.1', route => route.fulfill({ contentType: 'text/html', body: 'there' }))
  await page.goto(site.url + path)
  return sent
}
const check = async (page, width) => {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
  assert.deepEqual(violations.map(v => [v.id, v.nodes[0].target, v.nodes[0].any[0]?.message]), [])
}

for (const [name, root] of Object.entries(DESIGNS)) {
  for (const [colorScheme, width] of [['light', 320], ['dark', 1280]]) {
    onPage(`${name} ${colorScheme} at ${width}: fits, no error, no WCAG violation, browsing or searching`, { ...beta, colorScheme, viewport: { width, height: 700 } }, async (page, site) => {
      const errors = []
      page.on('pageerror', e => errors.push(e.message))
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
      await open(page, site, root)
      await check(page, width)
      await page.locator('#q').fill('pay')
      await check(page, width)
      await page.locator('#hits .more').first().click()
      await check(page, width)
      assert.deepEqual(errors, [])
    })
  }

  onPage(`${name}: the other pages fit, and stay in the design`, { ...beta, viewport: { width: 320, height: 700 } }, async (page, site) => {
    for (const path of ['access', 'changes', 'mcp-servers', 'suggest', 'analytics', 'tutorial']) {
      await open(page, site, `${root}${path}/`)
      await check(page, 320)
      assert.equal(new URL(await page.locator('.brand a').getAttribute('href'), site.url).pathname, root)
    }
  })

  onPage(`${name}: without JavaScript every link, view and detail works`, { ...beta, javaScriptEnabled: false }, async (page, site) => {
    await page.goto(site.url + root)
    assert.equal(await page.locator('#q').isVisible(), false)
    const rows = page.locator('#browse .group .links li[data-id]')
    const all = await rows.count()
    assert.ok(all > 400)
    assert.equal(await rows.filter({ visible: true }).count(), all)
    await page.getByRole('checkbox', { name: 'DoD-wide' }).check()
    const some = await rows.filter({ visible: true }).count()
    assert.ok(some > 20 && some < all / 2, `${some} of ${all}`)
    assert.ok(await page.locator('.view-note').isVisible())
    await page.locator('.view-note').getByRole('button', { name: 'Show all' }).click()
    assert.equal(await rows.filter({ visible: true }).count(), all)
    await page.locator('#browse .more').first().click()
    assert.ok(await page.locator('.details:popover-open .open').isVisible())
  })

  onPage(`${name}: search, arrow keys, Escape, Back and Enter`, beta, async (page, site) => {
    await open(page, site, root)
    await page.locator('#q').pressSequentially('pay')
    assert.match(await page.locator('#found').textContent(), /links\. Enter opens myPay/)
    assert.equal(await page.locator('#browse').isVisible(), false)
    await page.keyboard.press('ArrowDown')
    assert.match(await page.evaluate(() => document.activeElement.textContent), /^myPay/)
    await page.keyboard.press('/')
    assert.equal(await page.evaluate(() => document.activeElement.id), 'q')
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('#browse').isVisible(), true)
    await page.locator('#q').pressSequentially('leaveweb')
    await page.goBack()
    assert.equal(await page.locator('#q').inputValue(), '')
    assert.equal(await page.locator('#browse').isVisible(), true)
    await page.locator('#q').fill('mypay')
    await page.keyboard.press('Enter')
    await page.waitForURL(/mypay\.dfas\.mil/)
  })

  onPage(`${name}: the views filter the search, combine, and are in the address`, beta, async (page, site) => {
    await open(page, site, `${root}?view=guard-reserve`)
    const note = page.locator('#view-note')
    assert.match(await note.textContent(), /^Guard & Reserve only: \d+ links\.$/)
    await page.getByRole('checkbox', { name: 'No CAC' }).check()
    assert.match(await note.textContent(), /^Guard & Reserve \+ No CAC only/)
    assert.equal(new URL(page.url()).searchParams.get('view'), 'guard-reserve,open')
    await page.locator('#q').fill('mypay')
    await page.getByRole('button', { name: /from the full list/ }).click()
    assert.match(await page.locator('#hits a').first().textContent(), /^myPay/)
    assert.equal(await note.isVisible(), false)
    await page.locator('#q').fill('no cac')
    assert.match(await page.locator('#found').textContent(), /^\d+ links in No CAC/)
  })

  onPage(`${name}: pins come first, survive a reload, can be undone and shared`, { ...beta }, async (page, site) => {
    await open(page, site, root)
    await page.locator('#q').fill('leaveweb')
    await page.getByRole('button', { name: /^Pin LeaveWeb/ }).click()
    await page.locator('#q').fill('mypay')
    await page.locator('#hits a').first().focus()
    await page.keyboard.press('p')
    await page.locator('#toast').getByRole('button', { name: 'Undo' }).click()
    await page.reload()
    assert.equal(await page.locator('#q').inputValue(), 'mypay')
    await page.locator('#q').fill('')
    assert.deepEqual(await page.locator('#pinned li').count(), 1)
    assert.match(await page.locator('#pinned li a').textContent(), /LeaveWeb/)
    const id = await page.locator('#pinned li').getAttribute('data-id')
    await page.evaluate(() => localStorage.clear())
    await page.goto(`${site.url}${root}#pins=${id}`)
    await page.getByRole('button', { name: 'Add to my pins' }).click()
    assert.equal(await page.locator('#pinned li').count(), 1)
    assert.equal(new URL(page.url()).hash, '')
  })

  onPage(`${name}: an address-bar suggestion opens the link with that title and category`, beta, async (page, site) => {
    await open(page, site, root)
    const { title, category, url } = await page.locator('.details').nth(30).evaluate(el => ({ title: el.querySelector('h2').textContent, category: el.dataset.category, url: el.querySelector('.url').href }))
    await page.goto(`${site.url}${root}?q=${encodeURIComponent(`${title}\u200b {${category}}`)}`)
    await page.waitForURL(url)
  })

  onPage(`${name}: a misspelling is corrected, and Enter does not follow the guess`, beta, async (page, site) => {
    await open(page, site, root)
    await page.locator('#q').fill('leavewbe')
    assert.match(await page.locator('#found').textContent(), /^Nothing for “leavewbe”\. Showing “leaveweb”/)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(200)
    assert.ok(page.url().startsWith(site.url))
  })

  onPage(`${name}: a broken link is reported once, and leaving sends one summary`, beta, async (page, site) => {
    const sent = await open(page, site, root)
    await page.locator('#q').fill('mypay')
    await page.locator('#hits .more').first().click()
    await page.locator('.report-button').click()
    await page.getByText('We will check this link').waitFor()
    assert.equal(await page.locator('.report-button').isDisabled(), true)
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.waitForTimeout(200)
    assert.deepEqual(sent.map(s => s.to), ['/feedback/report', '/feedback/signals'])
    assert.equal(sent[1].body.searches[0].q, 'mypay')
  })
}

onPage('tasks: a search shows the matching task, which leads back to it', beta, async (page, site) => {
  await open(page, site, '/')
  await page.locator('#q').fill('leave')
  await page.locator('#task-hits').getByRole('link', { name: 'Take leave' }).click()
  assert.equal(await page.locator('#take-leave').isVisible(), true)
  assert.equal(await page.locator('#q').inputValue(), '')
})

onPage('tabs: a tab opens its page, and narrows a search', beta, async (page, site) => {
  await open(page, site, '/tabs/')
  const tab = page.locator('.tabs').getByRole('link', { name: /^Health/ })
  await tab.click()
  assert.equal(await page.locator('#health').isVisible(), true)
  assert.equal(await page.locator('#start').isVisible(), false)
  await page.goBack()
  assert.equal(await page.locator('#start').isVisible(), true)
  await page.locator('#q').fill('fitness')
  const n = Number(await tab.locator('.n').textContent())
  assert.ok(n > 0)
  await tab.click()
  assert.match(await page.locator('#found').textContent(), /in Health & fitness/)
})
