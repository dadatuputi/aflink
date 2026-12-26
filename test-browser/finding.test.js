// Finding links again and by group: the DoD-wide switch and the filters
// (search.js), and pinned and recent links (pins.js).
import assert from 'node:assert/strict'

import { onPage } from './site.js'

const rows = page => page.locator('.link-container:visible')
const pinned = page => page.locator('#your-links-list .pinned')
const stay = page => page.evaluate(() => document.addEventListener('click', e => { if (e.target.closest('a')) e.preventDefault() }))
const PHONE = { width: 390, height: 844 }

onPage('the DoD-wide switch shows only those links, says so, and searches only them', {}, async page => {
  const all = await rows(page).count()
  await page.getByRole('button', { name: /DoD-wide only/ }).click()
  assert.equal(await page.locator('#list-heading').textContent(), 'DoD-wide Links')
  const shown = await rows(page).count()
  assert.ok(shown > 0 && shown < all)
  assert.match(await page.locator('#view-note').textContent(), new RegExp(`the ${shown} DoD-wide links`))
  assert.match(await page.locator('[data-view=dod-wide]').textContent(), new RegExp(` ${shown}$`))
  assert.deepEqual(await rows(page).evaluateAll(els => els.filter(el => !el.dataset.tags.split(' ').includes('dod-wide')).length), 0)
  // No heading is left over an empty category
  assert.equal(await page.locator('#link-list > .list-group:visible').evaluateAll(els => els.filter(el => !el.querySelector('.link-container:not([hidden])')).length), 0)
  assert.match(page.url(), /[?&]view=dod-wide/)

  // Something only the whole list has
  await page.locator('#search-form').fill('leaveweb')
  assert.equal(await rows(page).count(), 0)
  await page.locator('#view-all').click()
  assert.ok(await rows(page).count() > 0)
  await page.locator('#search-form').fill('')
  assert.equal(await rows(page).count(), all)
  assert.doesNotMatch(page.url(), /view=/)
})

onPage('every filter opens from its address and counts its rows', { path: null }, async (page, site) => {
  for (const view of ['guard-reserve', 'civilian', 'space-force', 'open']) {
    await page.goto(`${site.url}/?view=${view}`)
    const button = page.locator(`[data-view=${view}]`)
    assert.equal(await button.getAttribute('aria-pressed'), 'true')
    assert.ok(await rows(page).count() > 0, view)
    assert.notEqual(await page.locator('#list-heading').textContent(), 'Official Links')
    assert.equal(await button.locator('.view-count').textContent(), ` ${await rows(page).count()}`)
  }
  await page.goto(`${site.url}/?view=nonsense`)
  assert.equal(await page.locator('[data-view=all]').getAttribute('aria-pressed'), 'true')
})

onPage('a pin stays after a reload, and can be taken off', {}, async page => {
  assert.equal(await page.locator('#your-links').isVisible(), false)
  const row = page.locator('#link-list .link-container').nth(3)
  const title = await row.locator('.main-link').textContent()
  await row.hover()
  await row.locator('.pin-link').click()
  await page.reload()
  assert.equal(await pinned(page).textContent(), '★ ' + title)
  await page.locator('#search-form').fill('mypay')
  assert.equal(await page.locator('#your-links').isVisible(), false)
  await page.locator('#search-form').fill('')
  await page.locator('#link-list .pin-link.on').click()
  assert.equal(await page.locator('#your-links').isVisible(), false)
})

onPage('a phone pins from the details dialog', { viewport: PHONE }, async page => {
  await page.locator('.summary-more').first().click()
  await page.locator('.pin-button').click()
  assert.equal(await page.locator('.pin-button').textContent(), 'Unpin')
  await page.keyboard.press('Escape')
  assert.equal(await pinned(page).count(), 1)
})

onPage('followed links are kept as recent, the last one first, and can be cleared', {}, async page => {
  await stay(page)
  const titles = []
  for (const i of [0, 1, 0]) {
    const link = page.locator('#link-list .main-link').nth(i)
    titles.push(await link.textContent())
    await link.click()
    await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close()))
  }
  await page.reload()
  assert.deepEqual(await page.locator('.your-link').allTextContents(), [titles[0], titles[1]])
  await page.locator('#clear-recent').click()
  assert.equal(await page.locator('#your-links').isVisible(), false)
})

onPage('a link to someone\'s pins asks before adding them', { path: null }, async (page, site) => {
  await page.goto(site.url)
  const ids = await page.locator('#link-list .main-link').evaluateAll(els => els.slice(0, 2).map(el => el.dataset.contentId))
  await page.goto('about:blank')
  await page.goto(`${site.url}/#pins=${ids.join(',')},made-up`)
  assert.equal(await pinned(page).count(), 0)
  assert.match(await page.locator('#shared-pins-text').textContent(), /2 pins/)
  assert.doesNotMatch(page.url(), /pins=/)
  await page.locator('#add-pins').click()
  assert.equal(await pinned(page).count(), 2)
})

onPage('the page works with storage blocked', { path: null }, async (page, site) => {
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get () { throw new Error('blocked') } }))
  await page.goto(site.url)
  await page.locator('.summary-more').first().click()
  await page.locator('.pin-button').click()
  await page.keyboard.press('Escape')
  assert.equal(await pinned(page).count(), 1)
})
