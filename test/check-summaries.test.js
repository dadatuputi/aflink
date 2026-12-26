import test from 'node:test'
import assert from 'node:assert/strict'

import { dueSummaries, summaryDates } from '../scripts/check-summaries.js'
import { mergeUsage } from '../scripts/merge-usage.js'

const blamed = (time, line) => `abc 1 1\ncommitter-time ${time}\nfilename x\n\t${line}`

test('a summary is dated by its own line, and due after a year', () => {
  const dates = summaryDates([
    blamed(1700000000, '    "old": {'), blamed(1600000000, '      "summary": "Old"'),
    blamed(1700000000, '    "seen": {'), blamed(1600000000, '      "summary": "Seen"'),
    blamed(1700000000, '    "new": {'), blamed(1790000000, '      "summary": "New"'),
  ].join('\n'))
  assert.equal(dates.old.getTime(), 1600000000000)
  const links = ['new', 'seen', 'old', 'none'].map(contentId => ({ contentId, title: contentId }))
  const descriptions = { old: { summary: 'Old' }, seen: { summary: 'Seen', reviewed: '2026-06-01' }, new: { summary: 'New' } }
  assert.deepEqual(dueSummaries(links, descriptions, dates, new Date('2026-12-25')).map(l => l.contentId), ['old'])
})

test('clicks of a link the portal moved are added up, links that share a title are not', () => {
  const rows = [
    { title: 'Moved', category: 'A', clicks: 5 }, { title: 'Shared', category: 'A', clicks: 4 },
    { title: 'Shared', category: 'B', clicks: 3 }, { title: 'Moved', category: 'B', clicks: 2 },
  ]
  assert.deepEqual(mergeUsage(rows, title => title === 'Shared' ? 2 : 1).map(r => [r.title, r.clicks]), [['Moved', 7], ['Shared', 4], ['Shared', 3]])
  assert.equal(rows[0].clicks, 5)
})
