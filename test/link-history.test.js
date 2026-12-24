// Which click counts from Google Analytics are published: anyone can send it a
// made-up title, so only links the site has or had count.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { countClicks, linkNames, linkVersions } from '../scripts/link-history.js'

const af = links => ['links_af.json', { afpCategorizedLinksDto: { links } }]
const long = `Tool ${'x'.repeat(120)}`
const names = linkNames([
  af({ PERSONNEL: [{ contentId: 'a1', title: 'Leave Tool' }] }),
  af({ 'PERSONNEL AND CAREER': [{ contentId: 'a1', title: 'Leave Tool (.mil only)' }], TRAINING: [{ contentId: 'a2', title: long }, { contentId: 'a3', title: 'Call 555-555-0100' }] }),
  ['links_override.json', [{ match: 'a1', title: 'Leave and Pay' }, { match: 'a2' }]],
  ['links_other.json', { OTHER: [{ contentId: 'o1', title: 'Widget Shop' }] }],
  ['links_unofficial.json', { UNOFFICIAL: [{ contentId: 'u1', title: 'Guide' }] }],
])
const clicks = (title, category, clicks = 1) => countClicks([{ title, category, clicks }], names).topLinks.length === 1

test('a link counts under every title and category it has had', () => {
  for (const title of ['Leave Tool', 'Leave Tool (.mil only)', 'Leave and Pay', ' Leave Tool ']) {
    for (const category of ['PERSONNEL', 'PERSONNEL AND CAREER']) assert.ok(clicks(title, category), `${title}: ${category}`)
  }
  assert.ok(clicks('Widget Shop', 'OTHER'))
  assert.ok(clicks('Guide', 'UNOFFICIAL'))
  assert.ok(clicks(long.slice(0, 100), 'TRAINING'), 'cut by Google Analytics')
})

test('anything else is dropped', () => {
  for (const [title, category] of [['Buy now', 'OTHER'], ['Leave Tool', 'Buy now'], ['Leave Tool', 'DETAILS'], ['Guide', 'OTHER'], ['(not set)', '(not set)'], ['Call 555-555-0100', 'TRAINING']]) {
    assert.ok(!clicks(title, category), `${title}: ${category}`)
  }
})

test('clicks add up per link and per category, most first', () => {
  const row = (title, category, clicks) => ({ title, category, clicks })
  assert.deepEqual(countClicks([row('Buy now', 'OTHER', 99), row('Leave Tool', 'PERSONNEL', 3), row('Leave Tool ', 'PERSONNEL', 2), row('Leave and Pay', 'PERSONNEL', 1), row('Widget Shop', 'OTHER', 7)], names), {
    topLinks: [row('Widget Shop', 'OTHER', 7), row('Leave Tool', 'PERSONNEL', 5), row('Leave and Pay', 'PERSONNEL', 1)],
    categories: [{ category: 'OTHER', clicks: 7 }, { category: 'PERSONNEL', clicks: 6 }],
  })
})

test('deleted links come out of the git history, and an empty version is passed over', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-'))
  const cwd = process.cwd()
  t.after(() => { process.chdir(cwd); fs.rmSync(dir, { recursive: true }) })
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args])
  git('init', '-q')
  fs.mkdirSync(`${dir}/src/links`, { recursive: true })
  for (const text of ['{"OTHER":[{"contentId":"o9","title":"Gone"}]}', '', '{"OTHER":[]}']) {
    fs.writeFileSync(`${dir}/src/links/links_other.json`, text)
    git('add', '.')
    git('commit', '-q', '-m', 'x')
  }
  process.chdir(dir)
  assert.equal(countClicks([{ title: 'Gone', category: 'OTHER', clicks: 1 }], linkNames(linkVersions())).topLinks.length, 1)
})
