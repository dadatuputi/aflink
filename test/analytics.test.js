// The visitor numbers: each period has its own count from GA4, because adding
// up daily counts counts a returning visitor once per day.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const script = path.resolve('scripts/fetch-analytics.js')

// GA4 with 366 days of 10 visitors a day, 25 a week, and as many over a range as it has days
const ga4 = `globalThis.fetch = async (url, { body }) => {
  const { dateRanges: [{ startDate }], dimensions = [] } = JSON.parse(body)
  const row = (dims, ...metrics) => ({ dimensionValues: dims.map(value => ({ value })), metricValues: metrics.map(n => ({ value: String(n) })) })
  const day = i => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10).replaceAll('-', '')
  const rows = !dimensions.length ? [row([], parseInt(startDate) + 1)]
    : dimensions[0].name === 'date' ? Array.from({ length: 366 }, (_, i) => row([day(i)], 10, 25, 40))
    : [row(['Widget Shop', 'OTHER'], 3)]
  return Response.json({ rows })
}`

test('visitors over a range and a week are counted by GA4, not added up', t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'analytics-'))
  t.after(() => fs.rmSync(cwd, { recursive: true }))
  fs.mkdirSync(path.join(cwd, 'src/links'), { recursive: true })
  fs.writeFileSync(path.join(cwd, 'src/links/links_other.json'), JSON.stringify({ OTHER: [{ contentId: 'o1', title: 'Widget Shop' }] }))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd })
  git('init', '-q')
  git('add', '.')
  git('commit', '-qm', 'links')
  execFileSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(ga4)}`, script], { cwd, env: { ...process.env, GA4_TOKEN: 't', GA4_PROPERTY_ID: '1' } })

  const { daily, ranges } = JSON.parse(fs.readFileSync(path.join(cwd, 'src/analytics.json')))
  assert.deepEqual(daily[0], { date: '20260101', users: 10, weekUsers: 25, pageviews: 40 })
  for (const days of [30, 90, 365]) {
    assert.deepEqual(ranges[days].totals, { uniqueUsers: days, pageviews: days * 40, linkClicks: 3 })
  }
})
