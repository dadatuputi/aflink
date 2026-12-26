// Temporary: where WebKit puts things differently from Chromium
import { chromium, webkit, devices } from 'playwright'
import { serveSite } from './site.js'

const site = await serveSite('_beta')
const browser = await webkit.launch()
const other = await chromium.launch()
console.log('WebKit', browser.version())
const DEVICES = {
  phone: { ...devices['iPhone 15'], deviceScaleFactor: 1 },
  small: { ...devices['iPhone SE'], deviceScaleFactor: 1 },
  tablet: { ...devices['iPad (gen 7)'], deviceScaleFactor: 1 },
  laptop: { viewport: { width: 1366, height: 768 } },
}
const STATES = ['idle', 'dark', 'hits', 'none', 'details', 'pins', 'scroll', 'filter', 'contents', 'tab', 'nojs', 'access', 'suggest', 'analytics']
const jobs = []
for (const [name, root] of [['tasks', '/'], ['tabs', '/tabs/'], ['sheet', '/sheet/']]) {
  for (const [device, options] of Object.entries(DEVICES)) {
    for (const state of STATES) {
      if (state === 'contents' && name === 'tabs') continue
      if (state === 'contents' && name === 'sheet' && device !== 'phone' && device !== 'small') continue
      if (state === 'filter' && !['phone', 'small'].includes(device)) continue
      if (state === 'tab' && name !== 'tabs') continue
      jobs.push([name, root, device, options, state])
    }
  }
}
// The place of everything that shows text or can be used, by what and where it is
const boxes = () => {
  const out = {}
  const seen = {}
  const kind = el => el.id && !/^(d-|t-)/.test(el.id) ? '#' + el.id : el.tagName.toLowerCase() + [...el.classList].filter(c => !/^(is-|btn)/.test(c)).map(c => '.' + c).join('')
  for (const el of document.querySelectorAll('body :is(a, button, input, label, legend, h1, h2, h3, p, b, small, svg, span, i, li, header, ul, select, textarea, dd, dt)')) {
    if (!el.checkVisibility({ visibilityProperty: true }) || el.closest('.visually-hidden, .skip, .grecaptcha')) continue
    const r = el.getBoundingClientRect()
    if (!r.width || r.top > 6000) continue
    const name = `${el.parentElement ? kind(el.parentElement) + '>' : ''}${kind(el)}`
    const n = seen[name] = (seen[name] || 0) + 1
    if (n > 60) continue
    out[`${name} ${n}`] = [r.left, r.top + scrollY, r.width, r.height].map(Math.round)
  }
  // Pieces of a row that lie over each other, and text that is cut off
  const faults = []
  for (const row of document.querySelectorAll('.r, .t, .hit, .top .wrap, .lead-in, .quick a, .tabs a, .views .view, .key span')) {
    if (!row.checkVisibility()) continue
    const parts = [...row.querySelectorAll(':scope > .access:not(:empty), :scope > .more, :scope > .pin, :scope > .host, :scope > .btn, :scope > .search, :scope > .brand, b, small')].filter(e => e.checkVisibility()).map(e => [e, e.getBoundingClientRect()])
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
      const [e, p] = parts[i], [f, q] = parts[j]
      if (e.contains(f) || f.contains(e)) continue
      const x = Math.min(p.right, q.right) - Math.max(p.left, q.left), y = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top)
      if (x > 2 && y > 4) faults.push(`${kind(e)} over ${kind(f)} by ${Math.round(x)}x${Math.round(y)} in "${row.textContent.trim().slice(0, 30)}"`)
    }
    if (row.scrollWidth > row.clientWidth + 14) faults.push(`cut off: ${kind(row)} "${row.textContent.trim().slice(0, 30)}"`)
  }
  return { out, faults }
}

async function open (engine, [name, root, device, options, state], label) {
  const { defaultBrowserType, ...use } = options
  const context = await engine.newContext({ ...use, colorScheme: state === 'dark' ? 'dark' : 'light' })
  await context.route(url => url.hostname !== '127.0.0.1', route => route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  page.on('pageerror', e => console.log(label, 'ERROR', e.message))
  await page.goto(site.url + root + (['access', 'suggest', 'analytics'].includes(state) ? state + '/' : ''))
  if (state === 'hits') await page.fill('#q', 'fitness')
  if (state === 'none') await page.fill('#q', 'zzqqx')
  if (state === 'details') await page.locator('#browse .more').nth(3).click()
  if (state === 'pins') {
    await page.evaluate(() => {
      const ids = [...document.querySelectorAll('.details')].map(d => d.id.slice(2))
      localStorage.setItem('aflink-pins', JSON.stringify([ids[3], ids[60], ids[90]]))
      localStorage.setItem('aflink-recent', JSON.stringify([ids[100], ids[130]]))
    })
    await page.reload()
  }
  if (state === 'filter') await page.click('.views-open')
  if (state === 'contents') await page.click('.top [popovertarget=contents]')
  if (state === 'tab') await page.click('.tabs a[href="#personnel"]')
  await page.waitForTimeout(300)
  const got = await page.evaluate(boxes)
  await context.close()
  return got
}

async function look (job) {
  const label = `${job[0]}-${job[2]}-${job[4]}`
  if (['dark', 'nojs', 'scroll'].includes(job[4])) return
  try {
    const [safari, chrome] = await Promise.all([open(browser, job, label), open(other, job, label)])
    const diffs = {}
    let same = 0
    for (const [key, a] of Object.entries(safari.out)) {
      const b = chrome.out[key]
      const name = key.replace(/ \d+$/, '')
      if (!b) { (diffs[name + ' only in WebKit'] ||= []).push(a); continue }
      const d = a.map((v, i) => v - b[i])
      // Left, width and height; the top only repeats what is above it
      if (Math.max(Math.abs(d[0]), Math.abs(d[2]), Math.abs(d[3])) > 5) (diffs[name] ||= []).push(`${b}=>${a}`)
      else same++
    }
    const missing = Object.keys(chrome.out).filter(key => !safari.out[key])
    const extra = safari.faults.filter(f => !chrome.faults.includes(f))
    console.log(`BOX ${label} same ${same}; missing ${missing.length} ${missing.slice(0, 3)}`)
    for (const [name, list] of Object.entries(diffs)) console.log(`DIFF ${label} ${name} x${list.length} ${list.slice(0, 2).join(' | ')}`)
    for (const f of extra.slice(0, 6)) console.log(`FAULT ${label} ${f}`)
    if (chrome.faults.length) console.log(`BOTH ${label} ${chrome.faults.length} ${chrome.faults[0]}`)
  } catch (e) { console.log(label, 'FAILED', e.message.split('\n')[0]) }
}
await Promise.all([0, 1, 2].map(async () => { while (jobs.length) await look(jobs.shift()) }))

// Why reports don't arrive in the tests
for (const routed of [true, false]) {
  const page = await browser.newPage()
  const note = (...x) => console.log('SEND', routed ? 'routed' : 'plain', ...x)
  page.on('console', m => note('console', m.type(), m.text().slice(0, 300)))
  page.on('request', r => { if (/feedback/.test(r.url())) note('request', r.url(), r.method(), String(r.postData()).slice(0, 80)) })
  page.on('response', r => { if (/feedback/.test(r.url())) note('response', r.status()) })
  page.on('requestfailed', r => note('failed', r.url().slice(0, 100), r.failure()?.errorText))
  if (routed) await page.route('**/feedback/*', route => { note('route'); return route.fulfill({ json: { ok: true } }) })
  await page.goto(site.url + '/')
  for (const keepalive of [true, false]) {
    note('keepalive', keepalive, await page.evaluate(async keepalive => {
      try { const r = await fetch('/feedback/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}', keepalive }); return `status ${r.status}` } catch (e) { return String(e) }
    }, keepalive))
  }
  await page.locator('#browse .more').first().click()
  await page.locator('.report-button').click()
  await page.waitForTimeout(1500)
  note('status', await page.locator('.report-status').textContent(), 'button', await page.locator('.report-button').getAttribute('aria-disabled'))
}
await other.close()
await browser.close()
site.close()
