import test from 'node:test'
import assert from 'node:assert/strict'

import { compare, changeLog, groupChanges } from '../scripts/change-log.js'

const link = (contentId, title, url, more) => ({ contentId, title, link: url, ...more })

test('compares versions of a link file', () => {
  const events = compare('Community', [
    { date: '2026-01-01', links: [link('a', 'One', 'https://one.mil'), link('b', 'Two', 'https://two.mil')] },
    { date: '2026-01-02', links: [link('a', 'One (.mil only)', 'https://one.mil'), link('b', 'Two', 'https://new.mil'), link('c', 'Three', 'https://three.mil')] },
    { date: '2026-01-03', links: [link('a', 'One', 'https://one.mil', { deprecatedSince: '2026-01-03' }), link('b', 'Two', 'https://new.mil')] },
  ])
  assert.deepEqual(events.map(e => [e.date, e.kind, e.id]), [
    ['2026-01-02', 'changed', 'b'], ['2026-01-02', 'added', 'c'],
    ['2026-01-03', 'dropped', 'a'], ['2026-01-03', 'removed', 'c'],
  ])
  assert.equal(events[0].oldUrl, 'https://two.mil')
})

test('a name with contact details never reaches the log', () => {
  const events = compare('Community', [
    { date: '2026-01-01', links: [] },
    { date: '2026-01-02', links: [link('a', 'Call 555-010-0199 for help', 'https://one.mil')] },
  ])
  assert.deepEqual(events, [])
})

test('the repository\'s own history gives a log, newest first, grouped by day', () => {
  const events = changeLog([], { since: '2026-01-01' })
  assert.ok(events.length)
  assert.deepEqual(events.filter(e => !/^https?:/.test(e.url)), [])
  assert.deepEqual(events.map(e => e.date), events.map(e => e.date).sort().reverse())
  assert.equal(groupChanges(events).reduce((n, g) => n + (g.events ?? g.items).length, 0), events.length)
})
