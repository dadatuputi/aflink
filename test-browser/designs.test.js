// The beta's redesign: the search-first homepage and the pages around it
import assert from 'node:assert/strict'
import AxeBuilder from '@axe-core/playwright'

import { onPage } from './site.js'

const beta = { dir: '_beta', path: null }
// The spam check's script, standing in: each check passes at once
const HUMAN = 'window.turnstile = { n: 0, render (el, o) { const n = ++this.n; setTimeout(() => o.callback("t" + n)); return n }, remove () {} }'

async function open (page, site, path = '/') {
  const sent = []
  await page.route('**/feedback/*', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ok: true, servers: {}, links: {} } })
    sent.push({ to: new URL(route.request().url()).pathname, body: JSON.parse(route.request().postData()) })
    return route.fulfill({ json: { ok: true } })
  })
  // Sites that are followed answer here
  await page.route(url => url.hostname !== '127.0.0.1', route => route.fulfill({ contentType: 'text/html', body: 'there' }))
  await page.goto(site.url + path)
  return sent
}
const check = async (page, width) => {
  // On failure, names what sticks out
  const wide = await page.evaluate(width => document.documentElement.scrollWidth === width ? '' : document.documentElement.scrollWidth + ': ' +
    [...document.querySelectorAll('body *')].filter(el => el.checkVisibility() && el.getBoundingClientRect().right > width + 0.5).slice(0, 5)
      .map(el => `${el.tagName}#${el.id}.${el.className} to ${el.getBoundingClientRect().right}`).join('; '), width)
  assert.equal(wide, '')
  // The year's dots sit as close as their days do; the arrow buttons beside them reach the same days
  const { violations } = await new AxeBuilder({ page }).exclude('.tl-dot').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
  assert.deepEqual(violations.map(v => [v.id, v.nodes[0].target, v.nodes[0].any[0]?.message]), [])
}
const box = (page, selector) => page.locator(selector).evaluate(el => el.getBoundingClientRect().toJSON())
const listing = page => page.evaluate(() => document.documentElement.classList.contains('listing'))
const save = (page, ids) => page.evaluate(n => localStorage.setItem('aflink-pins', JSON.stringify([...document.querySelectorAll('.details')].slice(0, n).map(d => d.id.slice(2)))), ids)

for (const [colorScheme, width] of [['light', 320], ['dark', 1280]]) {
  onPage(`home ${colorScheme} at ${width}: fits, no error, no WCAG violation, at rest, searching or in a task`, { ...beta, colorScheme, viewport: { width, height: 700 } }, async (page, site) => {
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    // Names the step an error came from
    const clean = step => assert.deepEqual(errors, [], step)
    await open(page, site)
    await save(page, 3)
    await page.reload()
    await check(page, width)
    clean('at rest')
    await page.locator('#q').fill('pay')
    await check(page, width)
    clean('searching')
    await page.locator('#hits .more').first().click()
    await check(page, width)
    // The copy glyph sits on the address's line, after it
    const [address, glyph] = [await box(page, ':popover-open .url'), await box(page, ':popover-open .where .copy')]
    assert.ok(glyph.left >= address.right && glyph.top < address.bottom && glyph.bottom > address.top, 'copy beside the address')
    assert.equal(await page.locator(':popover-open .where .copy').getAttribute('aria-label'), 'Copy address')
    clean('details')
    await page.keyboard.press('Escape')
    clean('Escape')
    await page.goto(site.url + '/?in=get-paid')
    await check(page, width)
    clean('in a task')
  })
}

// The search box sits in open space, with the lists at the foot of the screen
for (const [width, height] of [[1920, 1080], [1366, 768]]) {
  onPage(`home at ${width}x${height}: the first screen holds the search box and, at its foot, the lists`, { ...beta, viewport: { width, height } }, async (page, site) => {
    await open(page, site)
    await save(page, 3)
    await page.reload()
    const search = await box(page, '.search')
    const dock = await box(page, '#dock')
    assert.ok(Math.abs(search.left + search.width / 2 - width / 2) < 2, 'centered')
    assert.ok(search.top > height * 0.2 && search.bottom < height * 0.5, `search at ${search.top}`)
    assert.ok(dock.top - search.bottom >= 100, `gap ${dock.top - search.bottom}`)
    assert.ok(dock.bottom <= height && dock.bottom > height - 40, `lists end at ${dock.bottom}`)
    assert.equal(await page.evaluate(() => document.activeElement.id), 'q')
    for (const part of ['#pinned', '#most', '.dock .chips', '.dock .key']) assert.equal(await page.locator(part).isVisible(), true, part)
    // Saved beside Most opened
    assert.ok((await box(page, '#most')).left > (await box(page, '#pinned')).right)
  })
}
onPage('home at 1280x600: nothing overlaps on a short window', { ...beta, viewport: { width: 1280, height: 600 } }, async (page, site) => {
  await open(page, site)
  const search = await box(page, '.search')
  const dock = await box(page, '#dock')
  assert.ok(search.top >= 64 && dock.top - search.bottom >= 40, `${search.top}, ${dock.top - search.bottom}`)
  assert.ok(dock.bottom <= 600, `lists end at ${dock.bottom}`)
})
onPage('home on a phone: the search box, the lists, and targets a thumb can hit', { ...beta, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, async (page, site) => {
  await open(page, site)
  assert.ok((await box(page, '.search')).top < 300)
  assert.ok((await box(page, '.dock .chips')).bottom <= 844)
  assert.equal(await page.locator('.hint').isVisible(), false)
  const small = sel => page.locator(sel).evaluateAll(all => all.filter(el => el.checkVisibility()).map(el => el.getBoundingClientRect()).filter(r => r.height < 40).length)
  assert.equal(await small('.dock a, .dock button, .menu-open'), 0)
  await page.locator('.menu-open').tap()
  assert.equal(await page.locator('#menu').getByRole('link', { name: 'About' }).isVisible(), true)
  await page.keyboard.press('Escape')
  await page.locator('.dock').getByRole('link', { name: 'Get paid' }).tap()
  assert.equal(await small('#hits a, #hits button, #scope, .view'), 0)
})

onPage('the other pages fit, and lead home', { ...beta, viewport: { width: 320, height: 700 } }, async (page, site) => {
  for (const path of ['access', 'changes', 'mcp', 'suggest', 'analytics', 'tutorial']) {
    await open(page, site, `/${path}/`)
    await check(page, 320)
    assert.equal(await page.locator('.top .brand a').getAttribute('href'), '/')
  }
})

onPage('what changed is a year of dots, walked by dot, button and key', { ...beta, viewport: { width: 320, height: 700 } }, async (page, site) => {
  await open(page, site, '/changes/')
  await check(page, 320)
  await page.setViewportSize({ width: 1280, height: 800 })
  const on = () => page.locator('.tl-day.on').getAttribute('id')
  const days = await page.locator('.tl-day').evaluateAll(all => all.map(day => day.id))
  const seen = () => page.locator('.tl-day').filter({ visible: true }).count()
  // It opens on the newest day, and shows one day at a time
  assert.equal(await on(), days[0])
  assert.equal(await seen(), 1)
  assert.equal(await page.getByRole('button', { name: 'Later day' }).isDisabled(), true)
  await page.getByRole('button', { name: 'Earlier day' }).click()
  assert.equal(await on(), days[1])
  await page.keyboard.press('ArrowLeft')
  assert.equal(await on(), days[2])
  await page.keyboard.press('ArrowRight')
  assert.equal(await on(), days[1])
  await page.locator('.tl-dot').last().click()
  assert.equal(await on(), days.at(-1))
  assert.equal(await page.locator('.tl-day.on .tl-when').evaluate(el => el === document.activeElement), true)
  assert.equal(await page.getByRole('button', { name: 'Earlier day' }).isDisabled(), true)
  // Each dot's circle is centered on the line, at its day
  const off = await page.locator('.tl-dot').evaluateAll(dots => dots.filter(dot => {
    const hit = dot.getBoundingClientRect()
    const axis = dot.parentNode.getBoundingClientRect()
    const at = axis.left + dot.parentNode.clientWidth * parseFloat(dot.style.left) / 100
    return Math.abs(hit.left + hit.width / 2 - at) > 1 || Math.abs(hit.top + hit.height / 2 - (axis.bottom - 1)) > 1 || parseFloat(getComputedStyle(dot, '::before').width) > hit.width
  }).length)
  assert.equal(off, 0)
  // A source leaves only its days
  await page.getByRole('button', { name: 'Unofficial links' }).click()
  assert.ok(await page.locator('.tl-dot').filter({ visible: true }).count() < days.length)
  assert.equal(await seen(), 1)
  assert.equal(await page.locator('.tl-day.on .change-group').filter({ visible: true }).first().getAttribute('data-source'), 'Unofficial')
  await check(page, 1280)
})

onPage('an MCP server shows its last check, and takes a star and a report', { ...beta, serviceWorkers: 'block' }, async (page, site) => {
  await open(page, site, '/mcp/')
  const sent = []
  let stars = 3
  await page.route('**/feedback/votes', route => route.fulfill({ json: { ok: true, servers: {
    aflink: { star: stars, down: 0, check: { day: '2026-12-26', ok: true, tools: 2, signIn: false } },
    'VA disability benefits': { star: 0, down: 2, check: { day: '2026-12-26', ok: false, tools: 0, signIn: false } },
  } } }))
  await page.route('**/feedback/vote', route => {
    const body = JSON.parse(route.request().postData())
    sent.push(body)
    return body.subject === 'mcp:Military pay' ? route.fulfill({ status: 429, json: { ok: false, error: 'Try tomorrow.' } }) : route.fulfill({ json: { ok: true, count: body.undo ? --stars : ++stars } })
  })
  await page.route('https://challenges.cloudflare.com/**', route => route.fulfill({ contentType: 'text/javascript', body: HUMAN }))
  await page.reload()
  const card = name => page.locator(`.server[data-server="${name}"]`)
  await assert.doesNotReject(card('aflink').getByText('Answered 26 Dec, 2 tools').waitFor())
  assert.equal(await card('VA disability benefits').getByText('No answer 26 Dec').isVisible(), true)
  assert.equal(await card('VA disability benefits').getByText('2 reported this week').isVisible(), true)
  assert.equal(await card('Military pay').locator('.checked').count(), 0)
  const star = card('aflink').getByRole('button', { name: /Star aflink/ })
  await star.click()
  await assert.doesNotReject(card('aflink').locator('.vote[data-kind="star"][aria-pressed="true"]').waitFor())
  assert.equal(await star.locator('.n').textContent(), '4')
  assert.deepEqual(sent[0], { subject: 'mcp:aflink', kind: 'star', undo: false, token: 't1' })
  // It is remembered, and a second press takes it back
  await page.reload()
  await assert.doesNotReject(card('aflink').locator('.vote[data-kind="star"][aria-pressed="true"]').waitFor())
  await star.click()
  await assert.doesNotReject(card('aflink').locator('.vote[data-kind="star"][aria-pressed="false"]').waitFor())
  assert.equal(sent[1].undo, true)
  await card('Military pay').getByRole('button', { name: /Report Military pay/ }).click()
  await assert.doesNotReject(page.getByText('Try tomorrow.').waitFor())
  await check(page, 1280)
})

onPage('without JavaScript the timeline is the spine, and its dots are links', { ...beta, javaScriptEnabled: false }, async (page, site) => {
  await page.goto(site.url + '/changes/')
  assert.equal(await page.locator('#tl').getAttribute('data-look'), 'spine')
  assert.equal(await page.locator('.tl-day').filter({ visible: true }).count(), await page.locator('.tl-dot').count())
})

onPage('without JavaScript every link, task, filter and detail works', { ...beta, javaScriptEnabled: false }, async (page, site) => {
  await page.goto(site.url + '/')
  assert.equal(await page.locator('#q').isVisible(), false)
  const rows = page.locator('#browse .group .links li[data-id]')
  const all = await rows.count()
  assert.ok(all > 400)
  assert.equal(await rows.filter({ visible: true }).count(), all)
  await page.locator('.dock').getByRole('link', { name: 'Get paid' }).click()
  assert.ok((await box(page, '#get-paid')).top < 200)
  await page.locator('.view', { hasText: 'DoD-wide' }).click()
  const some = await rows.filter({ visible: true }).count()
  assert.ok(some > 20 && some < all / 2, `${some} of ${all}`)
  await page.locator('.view-note').getByRole('button', { name: 'Show all' }).click()
  assert.equal(await rows.filter({ visible: true }).count(), all)
  await page.locator('#browse .more').first().click()
  assert.ok(await page.locator('.details:popover-open .open').isVisible())
})

// What a page looks like when its layout has come apart, whatever its words
const mess = () => {
  const seen = e => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 0
  const say = e => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}${typeof e.className === 'string' && e.className ? '.' + e.className.split(' ')[0] : ''} "${(e.getAttribute('aria-label') || e.textContent).trim().slice(0, 30)}"`
  const all = [...document.querySelectorAll('body *')].filter(seen)
  return {
    // The page scrolls sideways
    wide: document.documentElement.scrollWidth - innerWidth,
    // A button with nothing behind it: no form, no popover, no label or summary
    dead: all.filter(e => e.matches('button, select, [role="button"]') && !(e.popoverTargetElement || e.form || e.closest('label, summary'))).map(say),
    // A sentence set as columns: words on both sides of an element, in a flex or grid box
    split: all.filter(e => /flex|grid/.test(getComputedStyle(e).display) && e.children.length &&
      [...e.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()).length > 1).map(say),
    // A box drawn around nothing
    empty: all.filter(e => e.matches('main section, main ul, main ol, main table, main form') && !e.textContent.trim()).map(say),
  }
}

for (const [width, colorScheme] of [[1280, 'dark'], [390, 'light']]) {
  onPage(`without JavaScript no page is a mess, ${width} wide`, { ...beta, javaScriptEnabled: false, viewport: { width, height: 800 }, colorScheme }, async (page, site) => {
    for (const path of ['/', '/changes/', '/access/', '/mcp/', '/analytics/', '/tutorial/', '/suggest/', '/overrides/']) {
      await page.goto(site.url + path)
      assert.ok(await page.locator('h1').first().isVisible(), path)
      assert.deepEqual(await page.evaluate(mess), { wide: 0, dead: [], split: [], empty: [] }, path)
    }
    // The form's way out, for someone who cannot use it
    await page.goto(site.url + '/suggest/')
    assert.ok(await page.getByRole('link', { name: 'Suggest it on GitHub instead' }).isVisible())
  })
}

onPage('search, arrow keys, Escape, Back and Enter', beta, async (page, site) => {
  await open(page, site)
  await page.locator('#q').pressSequentially('pay')
  assert.match(await page.locator('#found').textContent(), /^\d+ of \d+$/)
  assert.equal(await page.locator('#hits > .hit').count(), Number((await page.locator('#found').textContent()).split(' ')[0]))
  assert.equal(await page.locator('#hits .hit').first().locator('.enter').isVisible(), true)
  assert.equal(await page.locator('#dock').isVisible(), false)
  // An MCP server the search matches is offered beside the tasks, and leads to its place on /mcp
  const servers = page.locator('#mcp-hits li:not([hidden]) a')
  assert.deepEqual(await servers.allTextContents(), ['Military pay'])
  const place = await servers.getAttribute('href')
  assert.match(place, /^\/mcp\/#s-military-pay$/)
  await page.keyboard.press('ArrowDown')
  assert.match(await page.evaluate(() => document.activeElement.textContent), /^myPay/)
  await page.keyboard.press('/')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'q')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('#dock').isVisible(), true)
  await page.locator('#q').pressSequentially('leaveweb')
  await page.goBack()
  assert.equal(await page.locator('#q').inputValue(), '')
  assert.equal(await listing(page), false)
  await page.locator('#q').fill('mypay')
  // The link opens in a new tab, and its details wait here for how it went
  await page.context().route(/mypay\.dfas\.mil/, route => route.fulfill({ contentType: 'text/html', body: 'myPay' }))
  const [tab] = await Promise.all([page.context().waitForEvent('page'), page.keyboard.press('Enter')])
  assert.match(tab.url(), /mypay\.dfas\.mil/)
  assert.equal(await tab.evaluate(() => window.opener), null)
  assert.match(await page.locator('.details:popover-open h2').textContent(), /^myPay/)
  assert.equal(new URL(page.url()).searchParams.get('q'), 'mypay')
  // Typing again puts them away
  await page.locator('#q').pressSequentially('x')
  assert.equal(await page.locator('.details:popover-open').count(), 0)
  // Most opened has the same details button as a saved link
  await page.locator('#q').fill('')
  await page.locator('#most li').first().hover()
  await page.locator('#most li .peek').first().click()
  assert.equal(await page.locator('.details:popover-open .works').count(), 1)
})

onPage('a task fills the list, takes a search, and Back, Escape or its chip leaves it', beta, async (page, site) => {
  await open(page, site)
  await page.locator('.dock').getByRole('link', { name: 'Get paid' }).click()
  assert.equal(new URL(page.url()).searchParams.get('in'), 'get-paid')
  assert.match(await page.locator('#scope').textContent(), /^Get paid/)
  assert.match(await page.locator('#found').textContent(), /^\d+ links$/)
  assert.match(await page.locator('#hits a').first().textContent(), /^myPay$/)
  assert.equal(await page.locator('#hits .enter').first().isVisible(), false)
  assert.equal(await page.evaluate(() => document.activeElement.id), 'q')
  await page.locator('#q').fill('leaveweb')
  assert.match(await page.locator('#found').textContent(), /^Nothing for “leaveweb”$/)
  await page.getByRole('button', { name: 'Search all links' }).click()
  assert.match(await page.locator('#hits a').first().textContent(), /^LeaveWeb/)
  assert.equal(await page.locator('#scope').isVisible(), false)
  await page.goBack()
  assert.equal(await listing(page), false)
  await page.locator('.dock').getByRole('button', { name: /more$/ }).click()
  await page.locator('#contents a').first().click()
  assert.equal(await page.locator('#contents').isVisible(), false)
  assert.equal(await page.locator('#scope').isVisible(), true)
  await page.keyboard.press('Escape')
  assert.equal(await listing(page), false)
  await page.locator('.dock').getByRole('link', { name: 'All links, A to Z' }).click()
  assert.ok(await page.locator('#hits > .hit').count() > 400)
  await page.reload()
  assert.match(await page.locator('#scope').textContent(), /^All links/)
  await page.locator('#scope').click()
  assert.equal(await listing(page), false)
})

onPage('the box takes typing before the page has arrived, and searches for it', beta, async (page, site) => {
  // Types as soon as the box exists, long before the script at the end runs
  await page.addInitScript(() => new MutationObserver((_, watch) => {
    const q = document.getElementById('q')
    if (!q) return
    watch.disconnect()
    window.early = { shown: q.checkVisibility() }
    q.value = 'leaveweb'
  }).observe(document, { childList: true, subtree: true }))
  await open(page, site)
  assert.equal((await page.evaluate(() => window.early)).shown, true)
  assert.equal(await page.evaluate(() => document.activeElement.id), 'q')
  assert.match(await page.locator('#hits a').first().textContent(), /^LeaveWeb/)
})

onPage('Escape leaves a search, a task and the filters in turn, and leaves no spent steps behind', beta, async (page, site) => {
  await open(page, site)
  const steps = await page.evaluate(() => history.length)
  for (let round = 0; round < 3; round++) {
    await page.locator('#q').pressSequentially('pay')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !location.search)
  }
  assert.ok(await page.evaluate(() => history.length) <= steps + 1)
  await page.locator('#q').fill('pay')
  await page.locator('.view', { hasText: 'No CAC' }).click()
  await page.locator('#q').focus()
  await page.keyboard.press('Escape')
  assert.equal(await listing(page), true)
  await page.keyboard.press('Escape')
  assert.equal(await listing(page), false)
  // The meaning of the signs comes with a list that has one
  await page.locator('#q').fill('leaveweb')
  assert.equal(await page.locator('#results .key').isVisible(), true)
  assert.equal(await page.evaluate(() => { const r = document.querySelector('#hits .sign').getBoundingClientRect(); return document.elementFromPoint(r.x + 2, r.y - 12) !== null }), true)
  await page.goto(`${site.url}/?in=constructor`)
  assert.equal(await listing(page), false)
  await page.goto(`${site.url}/?in=saved`)
  assert.equal(await page.locator('#found').textContent(), 'No saved links yet')
  assert.equal(await page.locator('#nothing').isVisible(), false)
})

onPage('a search shows the matching task, which opens it', beta, async (page, site) => {
  await open(page, site)
  await page.locator('#q').fill('leave')
  await page.locator('#task-hits').getByRole('link', { name: 'Take leave' }).click()
  assert.match(await page.locator('#scope').textContent(), /^Take leave/)
  assert.equal(await page.locator('#q').inputValue(), '')
})

onPage('About works from a list, and the focus is never lost', beta, async (page, site) => {
  await open(page, site)
  const focused = () => page.evaluate(() => document.activeElement.closest('[data-id]')?.dataset.id || document.activeElement.id)
  await page.locator('#q').fill('pay')
  await page.locator('.top a[href="#about"]').click()
  assert.equal(await page.locator('#about').isVisible(), true)
  assert.equal(new URL(page.url()).hash, '#about')
  await page.goBack()
  assert.equal(await page.locator('#q').inputValue(), 'pay')
  await page.locator('#hits a').first().focus()
  const id = await focused()
  await page.keyboard.press('s')
  assert.equal(await focused(), id)
  await page.locator('#toast').getByRole('button', { name: 'Undo' }).press('Enter')
  assert.equal(await focused(), id)
  await page.locator('.view', { hasText: 'DoD-wide' }).click()
  assert.equal(await focused(), 'v-dod-wide')
})

onPage('plain phrases find their link', beta, async (page, site) => {
  await open(page, site)
  for (const [phrase, link] of [['ask for leave', /^LeaveWeb/], ['move my stuff', /DPS|Personal Property/], ['book a doctor', /^MHS GENESIS/], ['military id', /^ID Card/], ['retired pay', /^DFAS/]]) {
    await page.locator('#q').fill(phrase)
    assert.match(await page.locator('#hits a').first().textContent(), link, phrase)
  }
})

onPage('the filters come with a list, count its rows, combine, and are in the address', beta, async (page, site) => {
  await open(page, site)
  assert.equal(await page.locator('#views').isVisible(), false)
  await page.locator('#q').fill('pay')
  const chip = page.locator('.view', { hasText: 'No CAC' })
  const n = Number(await chip.locator('.n').textContent())
  await chip.click()
  assert.equal(await page.locator('#hits > .hit').count(), n)
  assert.equal(new URL(page.url()).searchParams.get('view'), 'open')
  // A filter that would leave nothing is not offered
  assert.equal(await page.locator('.view', { hasText: 'Space Force' }).isVisible(), false)
  await page.goto(`${site.url}/?view=guard-reserve,open`)
  assert.match(await page.locator('#found').textContent(), /^\d+ of \d+$/)
  assert.equal(await page.locator('.view :checked').count(), 2)
  await page.locator('#q').fill('mypay')
  await page.getByRole('button', { name: 'Search all links' }).click()
  assert.match(await page.locator('#hits a').first().textContent(), /^myPay/)
  assert.equal(await page.locator('.view :checked').count(), 0)
  await page.locator('#q').fill('no cac')
  assert.ok(await page.locator('#hits .sign.is-open').count() > 50)
  assert.equal(await page.locator('#hits .sign.is-mil').count(), 0)
})

onPage('only the exceptions carry a sign, and it says what it means', beta, async (page, site) => {
  await open(page, site)
  await page.locator('#q').fill('leaveweb')
  const sign = page.locator('#hits .hit').first().locator('.sign')
  assert.equal(await sign.getAttribute('aria-label'), 'Government network only')
  await sign.hover()
  assert.match(await sign.evaluate(el => getComputedStyle(el, '::after').content), /Government network only/)
  await page.locator('#q').fill('vmpf')
  assert.equal(await page.locator('#hits .hit').first().locator('.sign, .access').count(), 0)
})

onPage('saved links come first, survive a reload, can be undone, edited and shared', beta, async (page, site) => {
  await open(page, site)
  await page.locator('#q').fill('leaveweb')
  await page.getByRole('button', { name: /^Save: LeaveWeb/ }).click()
  assert.equal(await page.getByRole('button', { name: /^Saved: LeaveWeb/ }).getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('#dock').isVisible(), false)
  await page.locator('#q').fill('mypay')
  await page.locator('#hits a').first().focus()
  await page.keyboard.press('s')
  await page.locator('#toast').getByRole('button', { name: 'Undo' }).click()
  await page.reload()
  assert.equal(await page.locator('#q').inputValue(), 'mypay')
  await page.locator('#q').fill('')
  assert.deepEqual(await page.locator('#pinned li').count(), 1)
  assert.match(await page.locator('#pinned li a').textContent(), /LeaveWeb/)
  const id = await page.locator('#pinned li').getAttribute('data-id')
  assert.equal(await page.locator('#pinned').getByRole('button', { name: 'Copy a link that can be used to move your saves to another browser' }).isVisible(), true)
  // The saved link's details open from the first screen
  await page.locator('#pinned li').getByRole('button', { name: /^Details, / }).click()
  assert.equal(await page.locator('.details:popover-open .url').count(), 1)
  await page.keyboard.press('Escape')
  await page.locator('#pinned').getByRole('link', { name: 'Edit saved links' }).click()
  await page.locator('#hits .pin').click()
  assert.equal(await page.locator('#hits > .hit').count(), 0)
  await page.locator('#toast').getByRole('button', { name: 'Undo' }).click()
  assert.equal(await page.locator('#hits > .hit').count(), 1)
  await page.evaluate(() => localStorage.clear())
  await page.goto(`${site.url}/#pins=${id}`)
  await page.getByRole('button', { name: 'Save them here' }).click()
  assert.equal(await page.locator('#pinned li').count(), 1)
  assert.equal(new URL(page.url()).hash, '')
})

onPage('an address-bar suggestion opens the link with that title and category', beta, async (page, site) => {
  await open(page, site)
  const { title, category, url } = await page.locator('.details').nth(30).evaluate(el => ({ title: el.querySelector('h2').textContent, category: el.dataset.category, url: el.querySelector('.url').href }))
  await page.goto(`${site.url}/?q=${encodeURIComponent(`${title}\u200b {${category}}`)}`)
  await page.waitForURL(url)
  // Back shows the search, and does not open the link again
  await page.goBack()
  await page.waitForTimeout(300)
  assert.equal(new URL(page.url()).searchParams.get('q'), title)
})

onPage('a misspelling is corrected, and Enter does not follow the guess', beta, async (page, site) => {
  await open(page, site)
  await page.locator('#q').fill('leavewbe')
  assert.match(await page.locator('#found').textContent(), /^Nothing for “leavewbe”\. Showing “leaveweb”/)
  assert.equal(await page.locator('#hits .enter').first().isVisible(), false)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  assert.ok(page.url().startsWith(site.url))
})

onPage('a link marked down says so, and asks once whether it opened', { ...beta, serviceWorkers: 'block' }, async (page, site) => {
  await open(page, site)
  await page.locator('#q').fill('mypay')
  const id = await page.locator('#hits .hit').first().getAttribute('data-id')
  const since = Date.now() - 2 * 3600000
  const said = []
  await page.route('**/feedback/votes', route => route.fulfill({ json: { ok: true, servers: {}, links: {}, marked: { [id]: { state: 'down', since } } } }))
  await page.route('**/feedback/opened', route => { said.push(JSON.parse(route.request().postData())); return route.fulfill({ json: { ok: true } }) })
  await page.route('https://challenges.cloudflare.com/**', route => route.fulfill({ contentType: 'text/javascript', body: HUMAN }))
  await page.reload()
  await page.locator('#q').fill('mypay')
  const hit = page.locator('#hits .hit').first()
  const when = await page.evaluate(since => new Date(since).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }), since)
  await assert.doesNotReject(hit.getByRole('img', { name: `Seems down since ${when}` }).waitFor())
  assert.equal(await page.locator('#hits .sign.is-reported').count(), 1)
  // The link still opens: the mark only warns
  assert.match(await hit.locator('a').first().getAttribute('href'), /^https:/)
  await hit.locator('.more').click()
  const works = page.locator('.details:popover-open .works')
  assert.equal(await works.getByText(`Seems down since ${when}. You can still try it.`).isVisible(), true)
  await works.getByRole('button', { name: 'Yes', exact: true }).click()
  await assert.doesNotReject(works.getByText('Thank you. Checking it again.').waitFor())
  assert.deepEqual(said, [{ link: id, yes: true, token: 't1' }])
  assert.equal(await works.locator('.opened').isHidden(), true)
  assert.equal(await page.evaluate(() => document.activeElement.dataset.kind), 'down')
  await check(page, 1280)
  // A link that is not marked asks nothing
  await page.keyboard.press('Escape')
  await page.locator('#q').fill('leave')
  await page.locator('#hits .hit .more').first().click()
  assert.equal(await page.locator('.details:popover-open .works .seems').isHidden(), true)
})

onPage('the homepage asks how the new version is after the third link, and not again soon', { ...beta, serviceWorkers: 'block' }, async (page, site) => {
  await open(page, site)
  const sent = []
  await page.route('**/feedback/votes', route => route.fulfill({ json: { ok: true, servers: {}, links: {} } }))
  await page.route('**/feedback/comment', route => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: { ok: true, ref: 'r1' } }) })
  await page.route('https://challenges.cloudflare.com/**', route => route.fulfill({ contentType: 'text/javascript', body: HUMAN }))
  await page.reload()
  const ask = page.locator('#ask')
  // A link is opened, and the visitor comes back to the tab
  const back = () => page.evaluate(() => { document.dispatchEvent(new CustomEvent('aflink:follow')); document.dispatchEvent(new Event('visibilitychange')) })
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('aflink-ask')))
  const days = until => Math.round((until - Date.now()) / 86400000)
  assert.equal(await ask.isHidden(), true)
  await back()
  await back()
  assert.equal(await ask.isHidden(), true)
  await back()
  assert.equal(await ask.isVisible(), true)
  assert.equal(await page.evaluate(() => document.activeElement.id), 'q')

  await ask.getByRole('button', { name: 'Not now' }).click()
  assert.equal(await ask.isHidden(), true)
  assert.deepEqual({ ...await kept(), until: days((await kept()).until) }, { opens: 3, later: 1, until: 14 })
  await back()
  assert.equal(await ask.isHidden(), true)

  // Two weeks on
  await page.evaluate(() => localStorage.setItem('aflink-ask', JSON.stringify({ opens: 4, later: 1, until: 0 })))
  await back()
  await ask.getByRole('button', { name: 'Not good' }).click()
  await assert.doesNotReject(ask.locator('[data-vote="down"][aria-pressed="true"]').waitFor())
  assert.equal(days((await kept()).until), 30)
  await ask.getByRole('button', { name: 'Search' }).click()
  await assert.doesNotReject(ask.locator('[data-about="search"][aria-pressed="true"]').waitFor())
  assert.deepEqual(sent, [{ page: '/', asked: true, token: 't1', vote: 'down' }, { ref: 'r1', categories: ['search'] }])
  assert.equal(await ask.getByRole('link', { name: 'Add a note' }).getAttribute('href'), '/suggest/?kind=comment&ref=r1&vote=down&about=search')
  await ask.getByRole('button', { name: 'Close' }).click()
  assert.equal((await kept()).later, 1)

  // A third "Not now" ends it
  await page.evaluate(() => localStorage.setItem('aflink-ask', JSON.stringify({ opens: 9, later: 3, until: 0 })))
  await page.reload()
  await back()
  assert.equal(await ask.isHidden(), true)
})

onPage('a vote shows that it is being sent until the answer comes', { ...beta, serviceWorkers: 'block' }, async (page, site) => {
  await open(page, site)
  let answer
  await page.route('**/feedback/votes', route => route.fulfill({ json: { ok: true, servers: {}, links: {} } }))
  await page.route('**/feedback/vote', route => new Promise(resolve => { answer = () => resolve(route.fulfill({ json: { ok: true, count: 1 } })) }))
  await page.route('https://challenges.cloudflare.com/**', route => route.fulfill({ contentType: 'text/javascript', body: HUMAN }))
  await page.reload()
  await page.locator('#q').fill('mypay')
  await page.locator('#hits .hit .more').first().click()
  const home = page.locator('.details:popover-open .works .vote[data-kind="home"]')
  const look = () => home.evaluate(button => ({
    dots: getComputedStyle(button.querySelector('.n'), '::after').content,
    moving: getComputedStyle(button.querySelector('.n'), '::after').animationName,
    icon: getComputedStyle(button.querySelector('.icon')).animationName,
    count: button.querySelector('.n').textContent,
  }))
  assert.deepEqual(await look(), { dots: 'none', moving: 'none', icon: 'none', count: '' })
  await home.click()
  await assert.doesNotReject(page.locator('.works .vote[data-kind="home"][aria-disabled="true"]').waitFor())
  await assert.doesNotReject(page.waitForFunction(() => window.aflinkHuman && true))
  assert.deepEqual(await look(), { dots: '"..."', moving: 'vote-dots', icon: 'vote-breathe', count: '' })
  // Someone who asked for less motion gets the dots, standing still
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.deepEqual(await look(), { dots: '"..."', moving: 'none', icon: 'none', count: '' })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  while (!answer) await page.waitForTimeout(50)
  answer()
  await assert.doesNotReject(page.locator('.works .vote[data-kind="home"][aria-pressed="true"]').waitFor())
  assert.deepEqual(await look(), { dots: 'none', moving: 'none', icon: 'none', count: '1' })
})

onPage('a link takes "Did it work?", shows its reports, and leaving sends one summary', { ...beta, serviceWorkers: 'block' }, async (page, site) => {
  const sent = await open(page, site)
  await page.locator('#q').fill('mypay')
  const id = await page.locator('#hits .hit').first().getAttribute('data-id')
  const votes = []
  await page.route('**/feedback/votes', route => route.fulfill({ json: { ok: true, servers: {}, links: { [id]: { down: 2, home: 5, from: { gov: 1, home: 1 } }, gone: { down: 9 } } } }))
  await page.route('**/feedback/vote', route => {
    votes.push(JSON.parse(route.request().postData()))
    return route.fulfill({ json: { ok: true, count: votes.at(-1).undo ? 0 : 1, pass: votes.length === 1 ? `${Date.now() + 7200000}.pass` : undefined } })
  })
  await page.route('https://challenges.cloudflare.com/**', route => route.fulfill({ contentType: 'text/javascript', body: HUMAN }))
  await page.reload()
  // Safari sends the first page's summary as it reloads
  sent.length = 0
  await page.locator('#q').fill('mypay')
  const hit = page.locator('#hits .hit').first()
  // Two reports this week put a sign on the link, wherever it is listed
  await assert.doesNotReject(hit.getByRole('img', { name: '2 reports that it did not work' }).waitFor())
  assert.equal(await page.locator('#hits .sign.is-reported').count(), 1)
  await hit.locator('.more').click()
  const works = page.locator('.details:popover-open .works')
  assert.equal(await works.getByRole('button', { name: 'Site is down, 2 this week: 1 from a government network, 1 from home' }).isVisible(), true)
  assert.equal(await works.getByRole('button', { name: 'Worked at home, 5 in a year' }).isVisible(), true)
  assert.equal(await works.locator('.vote[data-kind="down"]').getAttribute('data-tip'), 'Site is down reports: 1 from a government network, 1 from home')
  const cac = works.getByRole('button', { name: 'CAC refused' })
  await cac.click()
  await assert.doesNotReject(works.locator('.vote[data-kind="cac"][aria-pressed="true"]').waitFor())
  assert.deepEqual(votes[0], { subject: `link:${id}`, kind: 'cac', undo: false, token: 't1' })
  assert.equal(await works.getByText('Thank you. Counted.').isVisible(), true)
  assert.equal(await hit.getByRole('img', { name: '3 reports that it did not work' }).count(), 1)
  // The details stay open, and a second press takes it back
  assert.equal(await page.evaluate(() => document.activeElement.dataset.kind), 'cac')
  await cac.click()
  await assert.doesNotReject(works.locator('.vote[data-kind="cac"][aria-pressed="false"]').waitFor())
  // One spam check covers the visit: the next vote sends the first one's pass
  assert.deepEqual([votes[1].undo, votes[1].token, votes[1].pass.endsWith('.pass')], [true, undefined, true])
  // "Site is down" asks from where before it counts
  await works.getByRole('button', { name: 'Site is down, 2 this week: 1 from a government network, 1 from home' }).click()
  assert.equal(votes.length, 2)
  await works.getByRole('button', { name: 'A government network', exact: true }).click()
  await assert.doesNotReject(works.locator('.vote[data-kind="down"][aria-pressed="true"]').waitFor())
  assert.deepEqual([votes[2].kind, votes[2].place], ['down', 'gov'])
  assert.equal(await works.locator('.where').isHidden(), true)
  // "Page moved" counts at once, then offers a box for the new address
  assert.equal(await works.locator('.moved').isHidden(), true)
  await works.getByRole('button', { name: 'Page moved' }).click()
  await assert.doesNotReject(works.locator('.vote[data-kind="moved"][aria-pressed="true"]').waitFor())
  assert.equal(votes.at(-1).kind, 'moved')
  await works.getByLabel('Where did it move? Optional.').fill('https://mypay.example.mil/new')
  sent.length = 0
  await works.getByLabel('Where did it move? Optional.').press('Enter')
  await assert.doesNotReject(works.getByText('A person checks the new address before the link changes.').waitFor())
  const { token, pass: used, ...moved } = sent.find(s => s.to === '/feedback/suggest').body
  assert.deepEqual(moved, { kind: 'correct', match: id, url: 'https://mypay.example.mil/new', note: 'Page moved' })
  sent.length = 0
  assert.equal(await works.locator('.moved').isHidden(), true)
  await check(page, 1280)
  // The form opens over the page, with the link filled in
  await page.locator('.details:popover-open .fix a').first().click()
  const form = page.frameLocator('#form iframe')
  await assert.doesNotReject(form.locator('#current strong').getByText('myPay').waitFor())
  assert.equal(await form.locator('header.top').isVisible(), false)
  assert.equal(await page.getByRole('dialog', { name: 'Fix a link' }).isVisible(), true)
  await form.locator('#note').press('Escape')
  await assert.doesNotReject(page.locator('#form:not([open])').waitFor({ state: 'attached' }))
  // Feedback starts with a thumb; what it is about and a note each send by themselves
  // The pass an earlier spam check left stands in for a new one
  const pass = await page.evaluate(() => { const p = `${Date.now() + 3600000}.${'a'.repeat(64)}`; sessionStorage.setItem('aflink-pass', p); return p })
  await page.locator('.foot').getByRole('link', { name: 'Feedback' }).click()
  const said = []
  await page.route('**/feedback/comment', route => { said.push(JSON.parse(route.request().postData())); return route.fulfill({ json: { ok: true, ref: 'r1', message: 'Thank you. A person reads every comment.' } }) })
  const good = form.getByRole('button', { name: 'Good', exact: true })
  await assert.doesNotReject(good.waitFor())
  assert.deepEqual([await form.locator('#title').isVisible(), await form.locator('#note').isVisible(), await form.locator('#rate-about').isVisible()], [false, false, false])
  await good.click()
  await assert.doesNotReject(form.getByRole('button', { name: 'Layout' }).waitFor())
  assert.equal(await good.getAttribute('aria-pressed'), 'true')
  await form.getByRole('button', { name: 'Layout' }).click()
  await assert.doesNotReject(form.locator('[data-about="layout"][aria-pressed="true"]').waitFor())
  await form.locator('#note').fill('Fast')
  await form.getByRole('button', { name: 'Send comment' }).click()
  await assert.doesNotReject(form.locator('#suggest-status').getByText('A person reads every comment.').waitFor())
  assert.deepEqual(said, [{ page: '/', pass, vote: 'up' }, { ref: 'r1', categories: ['layout'] }, { ref: 'r1', note: 'Fast' }])
  await page.getByRole('dialog', { name: 'Feedback' }).getByRole('button', { name: 'Close' }).click()
  // A click that would open a tab, without the tab: browsers differ in what the page behind then hears
  await hit.locator('.what > a').evaluate(a => {
    a.addEventListener('click', event => event.preventDefault(), { once: true })
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }))
  })
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(200)
  assert.deepEqual(sent.map(s => s.to), ['/feedback/signals'])
  assert.deepEqual([sent[0].body.searches[0].q, sent[0].body.link], ['mypay', id])
})

onPage('A thumb the spam check refused can be pressed again, with a new token', { ...beta, serviceWorkers: 'block', path: '/suggest/?kind=comment' }, async (page, site) => {
  await page.route('https://challenges.cloudflare.com/**', route => route.fulfill({ contentType: 'text/javascript', body: 'window.turnstile = { n: 1, render () { return 0 }, getResponse () { return "t" + this.n }, reset () { this.n++ } }; showTurnstile()' }))
  const tokens = []
  await page.route('**/feedback/comment', route => {
    tokens.push(JSON.parse(route.request().postData()).token)
    return route.fulfill({ json: tokens.length === 1 ? { ok: false, error: 'The spam check did not pass.' } : { ok: true, ref: 'r1' } })
  })
  await page.reload()
  const good = page.getByRole('button', { name: 'Good', exact: true })
  await good.click()
  await page.locator('#suggest-status').getByText('did not pass').waitFor()
  await good.click()
  await page.locator('#suggest-status').getByText('Counted').waitFor()
  assert.deepEqual(tokens, ['t1', 't2'])
})

onPage('"Site is down" from home, on a site that keeps to government networks, counts as .mil only', { ...beta, serviceWorkers: 'block' }, async (page, site) => {
  await open(page, site)
  const votes = []
  await page.route('**/feedback/vote', route => {
    votes.push(JSON.parse(route.request().postData()))
    return route.fulfill({ json: { ok: true, count: 1 } })
  })
  await page.route('https://challenges.cloudflare.com/**', route => route.fulfill({ contentType: 'text/javascript', body: HUMAN }))
  await page.reload()
  const id = await page.evaluate(() => document.querySelector('.details[data-access="mil"]').id.slice(2))
  await page.evaluate(id => document.getElementById(`d-${id}`).showPopover(), id)
  const works = page.locator('.details:popover-open .works')
  await works.getByRole('button', { name: 'Site is down' }).click()
  await works.getByRole('button', { name: 'Home or elsewhere' }).click()
  await assert.doesNotReject(works.getByText('Counted as “Only on .mil”').waitFor())
  assert.deepEqual(votes, [{ subject: `link:${id}`, kind: 'mil', undo: false, place: 'home', token: 't1' }])
  assert.equal(await works.locator('.vote[data-kind="down"]').getAttribute('aria-pressed'), 'false')
})
