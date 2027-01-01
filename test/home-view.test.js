import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { buildHome, groupUpkeep, nameParts } from '../scripts/home-view.js'
import { checkGroups, report } from '../scripts/check-groups.js'

const read = file => JSON.parse(fs.readFileSync(new URL(`../src/designs/${file}`, import.meta.url)))
const link = (contentId, title, url, extra = {}) => ({ contentId, title, link: url, summary: 's', detailMeta: 'm', ...extra })
const build = (links, tasks = []) => buildHome({
  categories: [{ category: 'PERSONNEL', links }], unofficial: [link('u', 'Tool', 'https://tool.example/')],
  groups: read('groups.json'), tasks,
})

test('an acronym heads its entry, whichever way round the title has it', () => {
  assert.deepEqual(nameParts('DTS (Defense Travel System)'), { head: 'DTS', rest: 'Defense Travel System' })
  assert.deepEqual(nameParts('Defense Travel System (DTS)'), { head: 'DTS', rest: 'Defense Travel System' })
  assert.deepEqual(nameParts('myPay | Leave and Earnings Statements'), { head: 'myPay', rest: 'Leave and Earnings Statements' })
  assert.deepEqual(nameParts('AF Portal'), { head: '', rest: 'AF Portal' })
})

test('every link is in one group, and an unknown category gets its own', () => {
  const home = buildHome({ categories: [{ category: 'BRAND NEW', links: [link('a', 'A', 'https://a.mil/')] }], unofficial: [], groups: read('groups.json'), tasks: [] })
  assert.deepEqual(home.groups.map(g => [g.id, g.links.length]), [['brand-new', 1]])
})

test('links with one name show their address, with the path on one site', () => {
  const home = build([link('a', 'AMS', 'https://ams.af.mil/'), link('b', 'AMS', 'https://my.af.mil/x/'), link('c', 'AMS', 'https://my.af.mil/y')])
  assert.deepEqual(home.groups[0].links.map(l => l.where).sort(), ['ams.af.mil', 'my.af.mil/x', 'my.af.mil/y'])
})

test('of two links with one name, the one the portal dropped says so', () => {
  const home = build([link('a', 'AMS', 'https://a.af.mil/', { statusNote: 'Removed from the AF Portal since May' }), link('b', 'AMS', 'https://b.af.mil/'), link('c', 'C', 'https://c.mil/', { statusNote: 'Removed from the AF Portal since May' })])
  assert.deepEqual(home.links.map(l => l.dropped), [true, false, false, false])
})

test('a deleted link is left out, and a task drops a link that is gone', () => {
  const tasks = [{ part: 'P', tasks: [{ task: 'Go', words: '', links: [{ id: 'a', name: 'A', about: '' }, { id: 'gone', name: 'G', about: '' }] }, { task: 'Empty', words: '', links: [{ id: 'gone' }] }] }]
  const home = build([link('a', 'A', 'https://a.mil/'), link('b', 'B', 'https://b.mil/', { isDeleted: true })], tasks)
  assert.deepEqual(home.links.map(l => l.id), ['a', 'u'])
  assert.deepEqual(home.parts[0].tasks.map(t => [t.id, t.links.map(l => l.id)]), [['go', ['a']]])
})

test('access and views come from the notes, and nothing is guessed', () => {
  const home = build([link('a', 'A', 'https://a.mil/', { access: 'open' }), link('b', 'B', 'https://b.mil/', { access: 'open', milOnly: true, tags: ['dod-wide'] }), link('c', 'C', 'https://c.mil/')])
  assert.deepEqual(home.links.map(l => [l.access, l.views]), [['open', ['open']], ['mil', ['dod-wide']], ['', []], ['', []]])
})

test('a link named under a group goes there, whatever its category', () => {
  const groups = [{ id: 'pay', name: 'Pay', categories: ['FINANCE'] }, { id: 'people', name: 'People', categories: ['PERSONNEL'], links: { orders: 'Orders' } }]
  const home = buildHome({ categories: [{ category: 'FINANCE', links: [link('orders', 'Orders', 'https://a.mil/'), link('b', 'B', 'https://b.mil/')] }], unofficial: [], groups, tasks: [] })
  assert.deepEqual(home.groups.map(g => [g.id, g.links.map(l => l.id)]), [['pay', ['b']], ['people', ['orders']]])
})

test('upkeep finds new categories, unplaced and gone links, and one address in two groups', () => {
  const groups = [{ id: 'pay', name: 'Pay', categories: ['FINANCE'], links: { old: 'Old' } }, { id: 'it', name: 'IT', categories: [], mixed: ['GENERAL'], links: { mail: 'Mail' } }]
  const found = groupUpkeep([
    { id: 'mail', title: 'Mail', url: 'https://mail.mil/', category: 'GENERAL' },
    { id: 'x', title: 'X', url: 'https://x.mil/', category: 'GENERAL' },
    { id: 'm2', title: 'Mail 2', url: 'http://www.mail.mil', category: 'FINANCE' },
    { id: 'n', title: 'N', url: 'https://n.mil/', category: 'BRAND NEW' },
  ], groups)
  assert.deepEqual(found.newCategories, ['BRAND NEW'])
  assert.deepEqual(found.unplaced.map(l => l.id), ['x'])
  assert.deepEqual(found.gone, [{ id: 'old', title: 'Old', group: 'Pay' }])
  assert.deepEqual(found.split.map(same => same.map(l => l.id)), [['mail', 'm2']])
  assert.equal(report(found).match(/^### /gm).length, 4)
})

const syncing = process.env.AFLINK_SYNC ? 'sync run: what needs a group is listed on the pull request' : false
test('every portal category and link has its group', { skip: syncing }, () => {
  assert.equal(report(checkGroups()), '')
})
