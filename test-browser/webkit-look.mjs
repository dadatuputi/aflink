// Temporary: pictures and measurements of the three redesigns in WebKit
import fs from 'node:fs'
import { webkit, devices } from 'playwright'
import { serveSite } from './site.js'

const out = 'webkit-look'
fs.mkdirSync(out, { recursive: true })
const site = await serveSite('_beta')
const browser = await webkit.launch()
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
async function look ([name, root, device, options, state]) {
  const label = `${name}-${device}-${state}`
  const context = await browser.newContext({ ...options, colorScheme: state === 'dark' ? 'dark' : 'light', javaScriptEnabled: state !== 'nojs' })
  await context.route(url => url.hostname !== '127.0.0.1', route => route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  page.on('pageerror', e => console.log(label, 'ERROR', e.message))
  try {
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
    if (state === 'scroll') await page.evaluate(() => scrollTo(0, 2600))
    if (state === 'filter') await page.click('.views-open')
    if (state === 'contents') await page.click('.top [popovertarget=contents]')
    if (state === 'tab') await page.click('.tabs a[href="#personnel"]')
    await page.waitForTimeout(300)
    if (state !== 'nojs') {
      console.log(label, JSON.stringify(await page.evaluate(() => {
        const box = el => { const r = el?.getBoundingClientRect(); return r && [r.left, r.top, r.right, r.bottom].map(Math.round).join(',') }
        return { view: `${innerWidth}x${innerHeight}`, wide: document.documentElement.scrollWidth, top: box(document.querySelector('.top')), pop: box(document.querySelector('[popover]:popover-open')) }
      })))
    }
    await page.screenshot({ path: `${out}/${label}.jpg`, type: 'jpeg', quality: 80 })
  } catch (e) { console.log(label, 'FAILED', e.message.split('\n')[0]) }
  await context.close()
}
await Promise.all([0, 1, 2].map(async () => { while (jobs.length) await look(jobs.shift()) }))
const page = await browser.newPage()
console.log(JSON.stringify(await page.evaluate(() => Object.fromEntries(['position-area:block-end', 'position-try-fallbacks:flip-block', 'grid-template:subgrid / subgrid', 'color:light-dark(red,blue)', 'color:oklch(.4 .1 20)', 'text-wrap:pretty', 'scroll-target-group:auto', 'height:100dvh', 'hyphens:auto'].map(d => [d, CSS.supports(...d.split(/:(.*)/s).slice(0, 2))])))))
await browser.close()
site.close()
