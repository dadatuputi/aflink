// What search.js does on the homepage: filtering, ranking, highlighting, the
// address bar, following a link and the two dialogs.
import assert from 'node:assert/strict'
import fs from 'node:fs'

import { onPage } from './site.js'

const DESKTOP = { width: 1200, height: 800 }
const PHONE = { width: 390, height: 844 }

const search = page => page.locator('#search-form')
const results = page => page.locator('#search-results .link-container:visible .main-link')
const focused = (page, selector) => page.evaluate(s => document.activeElement.matches(s), selector)
const visible = (page, selector) => page.locator(selector).isVisible()

// Records analytics events, and keeps link clicks from leaving the page
const watchClicks = page => page.evaluate(() => {
  window.sent = []
  window.gtag = (...args) => window.sent.push(args)
  window.followed = []
  document.addEventListener('click', e => {
    const a = e.target.closest('a')
    if (a) { e.preventDefault(); window.followed.push(a.href) }
  })
})

// The title and category of every row, in page order
const layout = page => page.evaluate(() => [...document.querySelectorAll('#link-list .category, #link-list .main-link, #unofficial-list .main-link')].map(e => e.innerHTML))

onPage('searching ranks, highlights and tags; clearing puts every row back', {}, async page => {
  const before = await layout(page)
  await search(page).fill('mypay')
  const titles = await results(page).allTextContents()
  assert.match(titles[0], /mypay/i)
  assert.match(await results(page).first().locator('mark').first().textContent(), /mypay/i)
  assert.ok(await visible(page, '#search-results .result-cat >> nth=0'))
  assert.equal(await page.locator('#list-heading').textContent(), 'Search results')
  assert.equal(await visible(page, '#link-list'), false)
  assert.equal(await visible(page, '#unofficial'), false)
  await search(page).fill('')
  assert.deepEqual(await layout(page), before)
  assert.equal(await page.locator('#list-heading').textContent(), 'Official Links')
  assert.ok(await visible(page, '#link-list'))
  assert.ok(await visible(page, '#unofficial'))
})

onPage('the page shows the same results, in the same order, as the shared ranking', {}, async page => {
  for (const query of ['travel', 'pay', 'mil only', 'training records']) {
    await search(page).fill('')
    const expected = await page.evaluate(q => {
      const words = AflinkSearch.parseQuery(q)
      const rows = [...document.querySelectorAll('#link-list .link-container, #unofficial-list .link-container')].map((row, order) => {
        const a = row.querySelector('.main-link')
        return {
          title: a.textContent,
          order,
          ...AflinkSearch.matchLink({
            title: a.textContent,
            url: a.getAttribute('href'),
            category: row.parentNode.querySelector('.category')?.textContent ?? AflinkSearch.UNOFFICIAL_CATEGORY,
            summary: row.querySelector('.summary-text')?.textContent ?? '',
            description: row.querySelector('.summary-more')?.getAttribute('data-description') ?? '',
            terms: row.dataset.terms ?? '',
            milOnly: !!row.querySelector('.mil-only'),
            popular: Number(row.dataset.popular) || 0,
            unofficial: !!row.closest('#unofficial-list'),
          }, words),
        }
      }).filter(r => r.matched).sort((a, b) => b.score - a.score || a.order - b.order)
      return rows.map(r => r.title)
    }, query)
    await search(page).fill(query)
    assert.ok(expected.length > 1, query)
    assert.deepEqual(await page.locator('#search-results .main-link').allTextContents(), expected, query)
  }
})

onPage('weaker matches wait behind a button', {}, async page => {
  await search(page).fill('pay')
  const more = page.locator('.more-results')
  const strong = await results(page).count()
  const weak = Number((await more.textContent()).match(/^\d+/)[0])
  assert.match(await more.textContent(), /more mentions? “pay” in/)
  await more.click()
  assert.equal(await results(page).count(), strong + weak)
  assert.equal(await more.count(), 0)
})

onPage('a search with no match says so', {}, async page => {
  await search(page).fill('zzqx <b>nothing</b>')
  assert.equal((await page.locator('#list p.alert-dark').textContent()).replace(/\s+/g, ' ').trim(), 'No results for zzqx <b>nothing</b>')
  assert.ok(await visible(page, '#list p.alert-dark'))
  assert.equal(await visible(page, '#link-list'), false)
  await search(page).fill('mypay')
  assert.equal(await visible(page, '#list p.alert-dark'), false)
})

onPage('a misspelled search shows the right spelling\'s results, and follows none of them', {}, async page => {
  await watchClicks(page)
  await search(page).fill('mypay')
  const expected = await results(page).allTextContents()
  await search(page).fill('mypya')
  assert.equal((await page.locator('#spelling').textContent()).trim(), 'No results for mypya. Showing results for mypay.')
  assert.ok(await visible(page, '#spelling'))
  assert.deepEqual(await results(page).allTextContents(), expected)
  assert.match(await page.locator('#search-status').textContent(), /^No results for mypya\. Showing mypay: \d+ results?$/)
  assert.equal(new URL(page.url()).searchParams.get('q'), 'mypya')
  await search(page).press('Enter')
  assert.deepEqual(await page.evaluate(() => window.followed), [])
  await search(page).fill('mypay')
  assert.equal(await visible(page, '#spelling'), false)
  await search(page).press('Enter')
  assert.equal(await page.evaluate(() => window.followed.length), 1)
})

onPage('an old suggestion for a link that is gone does not open a similar one', { path: null }, async (page, site) => {
  await page.goto(`${site.url}/?q=${encodeURIComponent('myPya\u200b {OTHER}')}`)
  assert.ok(await visible(page, '#spelling'))
  assert.equal(await page.locator('#exit-modal').evaluate(d => d.open), false)
})

// Cloudflare's Rocket Loader serves the site with a made-up type on every script
// that does not opt out; its own loader is blocked by the page's policy
onPage('search and ?q= work behind Rocket Loader', { path: null }, async (page, site) => {
  const html = fs.readFileSync('_site/index.html', 'utf8')
  site.changed['/'] = html.replace(/<script([^>]*>)[^]*?<\/script[^>]*>/gi, (script, rest) =>
    rest.includes('data-cfasync="false"') ? script : script.replace('<script', '<script type="0-text/javascript"'))
  await page.goto(site.url + '/?q=mypay')
  assert.equal(await page.locator('#search-form').inputValue(), 'mypay')
  assert.match(await page.locator('#search-results .main-link').first().textContent(), /mypay/i)
  await page.locator('#search-form').fill('travel')
  assert.match(await page.locator('#search-results .main-link').first().textContent(), /travel/i)
})

onPage('?q= searches on load, and typing keeps the address in step', { path: '/?q=mypay&x=1' }, async page => {
  assert.equal(await search(page).inputValue(), 'mypay')
  assert.match((await results(page).allTextContents())[0], /mypay/i)
  await search(page).fill('travel')
  assert.equal(await page.evaluate(() => location.search), '?q=travel&x=1')
  await search(page).fill('')
  assert.equal(await page.evaluate(() => location.search), '')
})

onPage('an address-bar suggestion opens its own link', {}, async (page, site) => {
  // The last link of a category: the suggestion must not settle for the first match
  const { title, category, href } = await page.evaluate(() => {
    const row = [...document.querySelectorAll('#link-list .link-container')].pop()
    return { title: row.querySelector('.main-link').textContent, category: row.parentNode.querySelector('.category').textContent, href: row.querySelector('.main-link').href }
  })
  let opened
  await page.context().route(url => url.href === href, route => { opened = route.request().url(); return route.fulfill({ contentType: 'text/html', body: 'arrived' }) })
  await page.goto(`${site.url}/?q=${encodeURIComponent(`${title}\u200b {${category}}`)}`)
  await page.waitForURL(href)
  assert.equal(opened, href)
})

onPage('Enter opens the best match and reports it', {}, async page => {
  await watchClicks(page)
  await search(page).click()
  await page.keyboard.type('mypay')
  const first = await results(page).first().evaluate(a => ({ title: a.textContent, href: a.href, category: a.closest('.link-container').querySelector('.result-cat').textContent }))
  await page.keyboard.press('Enter')
  assert.deepEqual(await page.evaluate(() => window.followed), [first.href])
  assert.deepEqual(await page.evaluate(() => window.sent), [['event', 'link_click', { link_title: first.title, link_url: first.href, link_category: first.category }]])
})

onPage('an unofficial link is reported as unofficial', {}, async page => {
  await watchClicks(page)
  await page.locator('#unofficial-list .main-link').first().click()
  const sent = await page.evaluate(() => window.sent)
  assert.equal(sent.length, 1)
  assert.equal(sent[0][2].link_category, await page.evaluate(() => AflinkSearch.UNOFFICIAL_CATEGORY))
})

onPage('following a link names it, and links it again in case it is slow', { viewport: DESKTOP }, async page => {
  await watchClicks(page)
  const link = page.locator('.main-link').first()
  const { title, href } = await link.evaluate(a => ({ title: a.textContent, href: a.href }))
  await link.click()
  const dialog = page.getByRole('dialog', { name: `Going to ${title}...` })
  await dialog.waitFor()
  assert.equal(await dialog.locator('.modal-header a').getAttribute('href'), href)
  assert.equal(await dialog.locator('.modal-header a').getAttribute('title'), href)
  assert.equal(await dialog.getByRole('link', { name: 'Not opening?' }).getAttribute('href'), '/access/')
  assert.ok(await dialog.getByRole('progressbar', { name: 'Opening the link' }).isVisible())
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
})

onPage('Back finds the page without the "Going to" dialog', { launch: { chromium: { ignoreDefaultArgs: ['--disable-back-forward-cache'] } } }, async (page, site) => {
  await page.evaluate(() => {
    window.addEventListener('pageshow', e => { window.restored = e.persisted })
    document.querySelector('.main-link').href = '/tutorial/'
  })
  await page.locator('.main-link').first().click()
  await page.waitForURL('**/tutorial/')
  await page.goBack({ waitUntil: 'commit' }) // a page kept in memory does not load again
  await page.waitForURL(site.url + '/', { waitUntil: 'commit' })
  // Not every browser keeps the page in memory under test
  console.log(`# kept in memory: ${await page.evaluate(() => window.restored === true)}`)
  assert.equal(await visible(page, '#exit-modal'), false)
  // The same event on a page that stayed open
  await watchClicks(page)
  await page.locator('.main-link').first().click()
  await page.locator('#exit-modal').waitFor()
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await page.locator('#exit-modal').waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.body.style.overflow === '')
})

onPage('the details dialog: filled from its row, closed four ways, focus goes back', { viewport: DESKTOP }, async page => {
  const row = page.locator('.link-container').filter({ has: page.locator('.summary-more') }).nth(1)
  const more = row.locator('.summary-more')
  const expected = await row.evaluate(r => ({
    title: r.querySelector('.main-link').textContent,
    open: r.querySelector('.main-link').getAttribute('href'),
    address: r.querySelector('.main-link').getAttribute('href'),
    addressGoes: r.querySelector('.main-link').getAttribute('href'),
    description: r.querySelector('.summary-more').getAttribute('data-description') || r.querySelector('.summary-text').textContent,
    meta: r.querySelector('.summary-more').getAttribute('data-meta') ?? '',
    edit: r.querySelector('.override-edit').getAttribute('href'),
    del: r.querySelector('.override-delete').getAttribute('href'),
  }))
  const dialog = page.getByRole('dialog', { name: expected.title, exact: true })
  const closers = {
    Escape: () => page.keyboard.press('Escape'),
    'the Close button': () => dialog.getByRole('button', { name: 'Close' }).click(),
    'a click outside': () => page.mouse.click(20, 400),
    'Enter on the Close button': async () => { await dialog.getByRole('button', { name: 'Close' }).focus(); await page.keyboard.press('Enter') },
  }
  for (const [how, close] of Object.entries(closers)) {
    await more.click()
    await dialog.waitFor()
    assert.deepEqual(await dialog.evaluate(d => ({
      title: d.querySelector('.modal-title').textContent,
      open: d.querySelector('.open-link').getAttribute('href'),
      address: d.querySelector('.url').textContent,
      addressGoes: d.querySelector('.url').getAttribute('href'),
      description: d.querySelector('.description').textContent,
      meta: d.querySelector('.meta').textContent,
      edit: d.querySelector('.edit-link').getAttribute('href'),
      del: d.querySelector('.delete-link').getAttribute('href'),
    })), expected)
    assert.ok(await focused(page, '#detail-modal, #detail-modal *'), 'focus moves into the dialog')
    await dialog.locator('.description').click()
    assert.ok(await dialog.isVisible(), 'a click inside leaves it open')
    await dialog.locator('.description').hover()
    await page.mouse.down()
    await page.mouse.move(20, 400)
    await page.mouse.up()
    assert.ok(await dialog.isVisible(), 'a drag from inside to outside leaves it open')
    await close()
    await dialog.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => assert.fail(`${how} did not close it`))
    assert.ok(await more.evaluate(b => b === document.activeElement), `focus did not go back after ${how}`)
  }
})

onPage('leaving the search box does not search again', {}, async page => {
  await search(page).click()
  await page.keyboard.type('mypay')
  await page.evaluate(() => {
    window.moves = 0
    new MutationObserver(m => { window.moves += m.length }).observe(document.getElementById('search-results'), { childList: true, subtree: true })
  })
  await page.keyboard.press('Tab')
  await page.waitForTimeout(100)
  assert.equal(await page.evaluate(() => window.moves), 0)
})

onPage('the phone menu opens and closes, and says so', { viewport: PHONE }, async page => {
  const button = page.getByRole('button', { name: 'Toggle navigation' })
  const menu = page.locator('#navbarResponsive')
  assert.equal(await menu.isVisible(), false)
  assert.equal(await button.getAttribute('aria-expanded'), 'false')
  await button.press('Enter')
  await page.waitForTimeout(500)
  assert.ok(await menu.getByRole('link', { name: 'Tutorial' }).isVisible())
  assert.equal(await button.getAttribute('aria-expanded'), 'true')
  await button.click()
  await page.waitForTimeout(500)
  assert.equal(await menu.isVisible(), false)
  assert.equal(await button.getAttribute('aria-expanded'), 'false')
})

onPage('Enter held since the page before opens nothing', { path: '/?q=mypay' }, async page => {
  await page.evaluate(() => { window.opened = 0; document.addEventListener('click', e => { window.opened++; e.preventDefault() }) })
  const send = (type, repeat) => page.locator('#search-form').dispatchEvent(type, { key: 'Enter', repeat, bubbles: true })
  await send('keydown', true)
  await send('keyup', false)
  assert.equal(await page.evaluate(() => window.opened), 0)
  await send('keydown', false)
  assert.equal(await page.evaluate(() => window.opened), 1)
})
