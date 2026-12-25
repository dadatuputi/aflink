// Every built page at phone and desktop size, light and dark: it loads without
// an error, fits its window and passes axe's WCAG A and AA rules. Then the
// parts of accessibility axe cannot see, and the site offline.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import AxeBuilder from '@axe-core/playwright'

import { onPage } from './site.js'

const PAGES = ['/', '/tutorial/', '/overrides/', '/analytics/']
const DESKTOP = { width: 1200, height: 800 }
const PHONE = { width: 320, height: 700 }
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

const violations = async page => (await new AxeBuilder({ page }).withTags(WCAG).analyze())
  .violations.map(v => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 3).map(n => `${n.target} ${n.any[0]?.message ?? ''}`).join('; ')}`)

for (const path of PAGES) {
  for (const [size, viewport] of [['phone', PHONE], ['desktop', DESKTOP]]) {
    for (const colorScheme of ['light', 'dark']) {
      onPage(`${path} ${size} ${colorScheme}: no error, no sideways scroll, no WCAG violation`, { path: null, viewport, colorScheme }, async (page, site) => {
        const errors = []
        page.on('pageerror', e => errors.push(e.message))
        await page.goto(site.url + path)
        assert.deepEqual(errors, [])
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width)
        assert.deepEqual(await violations(page), [])
      })
    }
  }
}

for (const colorScheme of ['light', 'dark']) {
  onPage(`${colorScheme}: search results, a dead link and both dialogs have no WCAG violation`, { viewport: DESKTOP, colorScheme }, async page => {
    // Highlights in a title, in a passage of a description and in both category tags
    for (const query of ['mypay', 'mypya', 'statements', 'travel', 'unofficial']) {
      await page.locator('#search-form').fill(query)
      await page.locator('#search-results .main-link').first().evaluate(a => a.classList.add('dead'))
      assert.deepEqual(await violations(page), [], query)
    }
    await page.locator('#search-results .summary-more').first().click()
    await page.locator('#detail-modal .open-link').waitFor()
    assert.deepEqual(await violations(page), [])
    await page.keyboard.press('Escape')
    await page.evaluate(() => {
      const link = document.querySelector('#search-results .main-link')
      link.addEventListener('click', e => e.preventDefault())
      link.click()
    })
    await page.locator('#exit-modal .progress').waitFor()
    assert.deepEqual(await violations(page), [])
  })
}

onPage('each page has its own title, one h1 and one main', { path: null }, async (page, site) => {
  const titles = []
  for (const path of PAGES) {
    await page.goto(site.url + path)
    titles.push(await page.title())
    assert.equal(await page.locator('h1').count(), 1, path)
    assert.equal(await page.locator('main').count(), 1, path)
  }
  assert.equal(new Set(titles).size, PAGES.length, titles.join(', '))
})

onPage('the number of results is announced', {}, async page => {
  const status = page.locator('[role=status]')
  const search = page.locator('#search-form')
  assert.equal(await status.count(), 1)
  assert.equal(await status.textContent(), '')
  await search.fill('mypay')
  const shown = await page.locator('#search-results .link-container:visible').count()
  assert.equal(await status.textContent(), shown === 1 ? '1 result' : `${shown} results`)
  await search.fill('Zzqx Nothing')
  assert.equal(await status.textContent(), 'No results for Zzqx Nothing')
  await search.fill('')
  assert.equal(await status.textContent(), '')
})

onPage('a row\'s correct and delete links name the link', {}, async page => {
  const row = page.locator('.link-container').first()
  const title = (await row.locator('.main-link').textContent()).trim()
  assert.equal(await row.locator('.override-edit').getAttribute('aria-label'), `Correct ${title}`)
  assert.equal(await row.locator('.override-delete').getAttribute('aria-label'), `Delete ${title}`)
})

onPage('every category is a heading', {}, async page => {
  const categories = await page.locator('.category').count()
  assert.ok(categories > 5)
  assert.equal(await page.locator('h3.category').count(), categories)
})

onPage('the theme buttons say which one is on', {}, async page => {
  const pressed = () => page.locator('#theme-toggle [aria-pressed=true]').allTextContents()
  assert.deepEqual(await pressed(), ['A'])
  await page.locator('[data-theme-choice=dark]').click()
  assert.deepEqual(await pressed(), ['☾'])
})

onPage('each range button says it is on and shows its own numbers', { path: '/analytics/' }, async page => {
  const { ranges, daily } = JSON.parse(fs.readFileSync('src/analytics.json'))
  const shown = page.locator('.usage-stack:visible')
  const buttons = await page.locator('#range-presets button:visible').all()
  assert.ok(buttons.length > 1)
  for (const button of [...buttons, buttons[0]]) {
    await button.click()
    assert.deepEqual(await page.locator('#range-presets [aria-pressed=true]').allTextContents(), [await button.textContent()])
    const days = Number(await button.getAttribute('data-range'))
    const { totals, topLinks, categories } = ranges[days]
    assert.equal(await shown.count(), 1)
    assert.deepEqual(await shown.locator('.num').allTextContents(), [totals.uniqueUsers, totals.pageviews, totals.linkClicks].map(n => n?.toLocaleString('en-US') ?? '–'))
    assert.equal(await shown.locator('.rank .r').count(), Math.min(topLinks.length, 10) + categories.length)
    const visits = daily.slice(-days)
    const columns = await shown.locator('.trend i').evaluateAll(all => all.map(i => Number(i.title.match(/: ([\d,]+)/)[1].replace(/,/g, ''))))
    const weeks = visits.filter((d, i) => i >= 6 && (visits.length - 1 - i) % 7 === 0 && d.weekUsers != null)
    assert.deepEqual(columns, days > 120 ? weeks.map(d => d.weekUsers) : visits.map(d => d.users))
    if (columns.length) assert.match(await shown.locator('.trend i.hi').getAttribute('title'), /busiest/)
  }
})

// What the page looks like, and what the browser and the buttons are told
const theme = page => page.evaluate(() => ({
  canvas: getComputedStyle(document.querySelector('#list')).backgroundColor,
  bars: document.getElementById('theme-color').content,
  scheme: getComputedStyle(document.documentElement).colorScheme,
  pressed: document.querySelector('#theme-toggle [aria-pressed=true]').dataset.themeChoice,
}))
const LIGHT = { canvas: 'rgb(238, 241, 247)', bars: '#00308F', scheme: 'light' }
const DARK = { canvas: 'rgb(13, 20, 36)', bars: '#091021', scheme: 'dark' }
const blockStorage = page => page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get () { throw new Error('blocked') } }))

for (const blocked of [false, true]) {
  onPage(`the theme follows the system until one is chosen${blocked ? ', with storage blocked' : ', and the choice is kept'}`, { path: null, viewport: DESKTOP, colorScheme: 'dark' }, async (page, site) => {
    if (blocked) await blockStorage(page)
    // The page hears of a change of the system's theme at its next frame
    const system = async colorScheme => {
      await page.emulateMedia({ colorScheme })
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    }
    const choose = choice => page.locator(`[data-theme-choice=${choice}]`).click()
    await page.goto(site.url)
    assert.deepEqual(await theme(page), { ...DARK, pressed: 'auto' })
    await system('light')
    assert.deepEqual(await theme(page), { ...LIGHT, pressed: 'auto' })
    await choose('dark')
    assert.deepEqual(await theme(page), { ...DARK, pressed: 'dark' })
    await page.reload()
    assert.deepEqual(await theme(page), blocked ? { ...LIGHT, pressed: 'auto' } : { ...DARK, pressed: 'dark' })
    await choose('light')
    await system('dark')
    assert.deepEqual(await theme(page), { ...LIGHT, pressed: 'light' })
    await choose('auto')
    assert.deepEqual(await theme(page), { ...DARK, pressed: 'auto' })
    await page.reload()
    assert.deepEqual(await theme(page), { ...DARK, pressed: 'auto' })
  })
}

onPage('without JavaScript every page is readable, in the light theme', { path: null, colorScheme: 'dark', javaScriptEnabled: false }, async (page, site) => {
  for (const path of PAGES) {
    await page.goto(site.url + path)
    assert.ok(await page.locator('main h1').count(), path)
    assert.equal(await page.locator('#theme-toggle').isVisible(), false)
    assert.equal(await page.locator('main .bg-sage').first().evaluate(e => getComputedStyle(e).backgroundColor), LIGHT.canvas, path)
  }
  assert.equal(await page.locator('.usage-stack:visible').count(), 1)
  assert.equal(await page.locator('#range-presets').isVisible(), false)
  await page.goto(site.url)
  assert.ok(await page.locator('#link-list .main-link').first().isVisible())
})

onPage('the request and open buttons show keyboard focus', {}, async page => {
  const outline = () => page.evaluate(() => {
    const s = getComputedStyle(document.activeElement)
    return document.activeElement.matches('.btn-request') && s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 2
  })
  await page.keyboard.press('Tab') // so focus counts as coming from the keyboard
  await page.locator('#update .btn-request').focus()
  assert.ok(await outline())
  await page.locator('.summary-more').first().focus()
  await page.keyboard.press('Enter')
  await page.locator('#detail-modal .open-link').waitFor()
  await page.locator('#detail-modal .open-link').focus()
  assert.ok(await outline())
})

onPage('Escape hides a .mil tooltip until the pointer or focus comes back', { viewport: DESKTOP }, async page => {
  const icon = page.locator('.mil-only:visible').first()
  const tip = () => icon.evaluate(el => getComputedStyle(el, '::after').display)
  await icon.hover()
  assert.equal(await tip(), 'block')
  await page.keyboard.press('Escape')
  assert.equal(await tip(), 'none')
  await page.mouse.move(0, 0)
  await icon.hover()
  assert.equal(await tip(), 'block')
  await page.mouse.move(0, 0)
  await icon.focus()
  assert.equal(await tip(), 'block')
  await page.keyboard.press('Escape')
  assert.equal(await tip(), 'none')
  await icon.blur()
  await icon.focus()
  assert.equal(await tip(), 'block')
})

onPage('reduced motion: jumps within the page are instant', { reducedMotion: 'reduce' }, async page => {
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), 'auto')
})

onPage('every tutorial screenshot is described', { path: '/tutorial/' }, async page => {
  const alts = await page.locator('main img').evaluateAll(imgs => imgs.map(i => i.alt))
  assert.ok(alts.length >= 6)
  assert.deepEqual(alts.filter(alt => alt.length < 20), [])
})

for (const colorScheme of ['light', 'dark']) {
  onPage(`${colorScheme}: the tutorial loads its own theme's screenshots, without moving the page`, { path: null, colorScheme, serviceWorkers: 'block' }, async (page, site) => {
    const requested = []
    page.on('request', r => { if (r.url().includes('/img/')) requested.push(new URL(r.url()).pathname) })
    // Until the images arrive, only their width and height hold their place
    let release
    const held = new Promise(resolve => { release = resolve })
    await page.route('**/img/*', async route => { await held; await route.continue() })
    await page.goto(site.url + '/tutorial/', { waitUntil: 'domcontentloaded' })
    const height = () => page.evaluate(() => document.documentElement.scrollHeight)
    const before = await height()
    release()
    const shown = page.locator('main img:visible')
    assert.equal(await shown.count(), 6)
    for (const img of await shown.all()) {
      await img.scrollIntoViewIfNeeded()
      await img.evaluate(i => i.decode())
      assert.ok(await img.evaluate(i => i.naturalWidth === Number(i.getAttribute('width')) && i.naturalHeight === Number(i.getAttribute('height'))))
    }
    assert.equal(await height(), before)
    assert.equal(requested.length, 6)
    assert.deepEqual(requested.filter(url => url.endsWith('-dark.png') !== (colorScheme === 'dark')), [])
  })
}

onPage('Open in the details dialog reports the row\'s category', {}, async page => {
  await page.evaluate(() => {
    window.sent = []
    window.gtag = (...args) => window.sent.push(args)
    document.querySelector('#detail-modal .open-link').addEventListener('click', e => e.preventDefault())
  })
  const category = (await page.locator('.category').first().textContent()).trim()
  const row = page.locator('.link-container').filter({ has: page.locator('.summary-more') }).first()
  const link = await row.locator('.main-link').evaluate(a => ({ title: a.textContent, href: a.href }))
  await row.locator('.summary-more').click()
  await page.locator('#detail-modal .open-link').click()
  assert.deepEqual(await page.evaluate(() => window.sent), [['event', 'link_click', { link_title: link.title, link_url: link.href, link_category: category }]])
})

onPage('offline, the homepage still opens and searches', {}, async (page, site) => {
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  site.close() // the server is gone, as far as the browser can tell
  await page.goto(site.url + '/?q=mypay')
  assert.ok(await page.locator('#search-results .link-container').first().isVisible())
})

onPage('online, a changed page replaces the one kept for offline use', {}, async (page, site) => {
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  site.changed['/'] = '<title>Newer</title>'
  await page.goto(site.url + '/')
  assert.equal(await page.title(), 'Newer')
})

onPage('on a phone, a section chosen in the menu is not left under it', { viewport: { width: 390, height: 700 } }, async page => {
  const button = page.locator('.navbar-toggler')
  await button.click()
  await page.locator('#navbarResponsive a[href*="#"]').first().click()
  assert.equal(await page.locator('#navbarResponsive').isVisible(), false)
  assert.equal(await button.getAttribute('aria-expanded'), 'false')
})

onPage('going back shows the theme chosen on the page before', { colorScheme: 'light' }, async page => {
  await page.evaluate(() => {
    localStorage.setItem('aflink-theme', 'dark')
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
  })
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  assert.equal(await page.locator('[data-theme-choice=dark]').getAttribute('aria-pressed'), 'true')
})

onPage('only the homepage calls Home the current page', { path: null }, async (page, site) => {
  for (const [path, count] of [['/', 1], ['/tutorial/', 0], ['/overrides/', 0], ['/analytics/', 0]]) {
    await page.goto(site.url + path)
    assert.equal(await page.locator('[aria-current=page]').count(), count, path)
  }
  assert.match(await page.locator('.trend').first().getAttribute('aria-label'), /^Daily visitors, .+ to .+\. Busiest day, .+: [\d,]+$/)
})

for (const width of [320, 768]) {
  onPage(`${width}px: dates on the overrides page keep clear of the text beside them`, { path: '/overrides/', viewport: { width, height: 700 } }, async page => {
    const overlaps = await page.locator('#link-list .link-container').evaluateAll(rows => rows.filter(row => {
      const range = document.createRange()
      range.selectNodeContents(row.children[1])
      return range.getBoundingClientRect().right > row.children[2].getBoundingClientRect().left + 1
    }).length)
    assert.equal(overlaps, 0)
  })
}
