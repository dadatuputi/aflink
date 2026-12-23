// The workflows that commit to master share one queue, and edit the link
// files through scripts/jq-in-place.sh.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { gzipSync } from 'node:zlib'

import { decodeSubmission } from '../scripts/decode-submission.js'
import { issueField } from '../scripts/issue-fields.js'
import { isWebUrl } from '../scripts/is-web-url.js'
import { keepMilOnly } from '../scripts/keep-mil-only.js'

const workflow = name => fs.readFileSync(`.github/workflows/${name}.yml`, 'utf8')

for (const name of ['link_add', 'link_override', 'link_delete', 'link_update_af', 'analytics', 'domain_check']) {
  test(`${name} waits its turn to commit and starts from the tip of master`, () => {
    const text = workflow(name)
    assert.match(text, /^concurrency:\n {2}group: master-commits\n {2}queue: max$/m)
    assert.match(text, /uses: actions\/checkout@v\d+\n\s+with:\n\s+ref: /)
  })
}

const edit = (file, ...args) => spawnSync('scripts/jq-in-place.sh', [file, ...args], { encoding: 'utf8' })

test('jq-in-place.sh edits a file, and leaves it alone when jq fails', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jq-in-place-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const file = path.join(dir, 'links.json')
  fs.writeFileSync(file, '{"OTHER": []}')

  assert.equal(edit(file, '--arg', 'T', 'A "quoted" title', '.OTHER += [{title: $T}]').status, 0)
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { OTHER: [{ title: 'A "quoted" title' }] })

  const before = fs.readFileSync(file, 'utf8')
  assert.notEqual(edit(file, '.OTHER | nonsense').status, 0)
  assert.equal(fs.readFileSync(file, 'utf8'), before)
})

test('only an issue closed as completed approves its request', () => {
  assert.match(workflow('issue_closure'), /const approved = stateReason === 'completed'/)
})

test('a failure before a pipe fails the step', () => {
  for (const file of fs.readdirSync('.github/workflows')) {
    const text = fs.readFileSync(`.github/workflows/${file}`, 'utf8')
    if (/\| tee /.test(text)) assert.match(text, /^defaults:\n {2}run:\n {4}shell: bash$/m, file)
  }
})

test('a request needs a full web address', () => {
  for (const url of ['https://www.example.mil/tool?x=1', 'http://example.mil']) assert.ok(isWebUrl(url), url)
  for (const url of ['', 'www.example.mil/tool', 'javascript:alert(1)', '/gcss-af/page', 'https://', 'https://a b', 'https://www.my.af.mil@example.com/login']) assert.ok(!isWebUrl(url), url)
})

const pack = data => gzipSync(JSON.stringify(data)).toString('base64')
const submission = (source, title = 'Widget') => ({ pages: [{ source, afpCategorizedLinksDto: { links: { A: [
  { contentId: `c${'1'.padEnd(32, '0')}`, title, link: 'https://widget.example.mil' }] } } }] })

test('an issue-form submission is checked like a direct one', () => {
  const good = JSON.parse(decodeSubmission(pack(submission('index:manageApplications', 'Two\nlines'))).json)
  assert.equal(good.pages[0].afpCategorizedLinksDto.links.A[0].title, 'Two lines')
  assert.throws(() => decodeSubmission(pack(submission('index:manageApplications\nBASH_ENV=x'))), /Unknown portal page/)
  assert.throws(() => decodeSubmission(pack({ pad: ' '.repeat(9 * 1024 * 1024) })))
})

test('retitling a link keeps the .mil only mark its old title carried', () => {
  const links = [{ contentId: 'a', title: 'Foo (.mil only)' }, { contentId: 'b', title: 'Bar' }, { contentId: 'c', title: 'Baz [.mil only]' }]
  const descriptions = { a: { summary: 'S' }, c: { milOnly: false } }
  assert.equal(keepMilOnly(links, descriptions, 'a'), true)
  assert.deepEqual(descriptions.a, { summary: 'S', milOnly: true })
  assert.equal(keepMilOnly(links, descriptions, 'b'), false)
  assert.equal(keepMilOnly(links, descriptions, 'c'), false)
})

test('a field left blank reads as empty, not as the next header', () => {
  const body = '### New Link Title\n\n### New Link URL\n\nhttps://example.mil'
  assert.equal(issueField(body, 'New Link Title'), '')
  assert.equal(issueField(body, 'New Link URL'), 'https://example.mil')
})

test('the sync reminder looks for a step the portal sync has', () => {
  const [, step] = workflow('af_sync_reminder').match(/\.name == "([^"]+)"/)
  assert.ok(workflow('portal_sync').includes(`- name: ${step}\n`))
})

test('the deploy runs the tests on the site it is about to publish', () => {
  const text = workflow('build')
  const at = ['run: npm run build', 'run: npm test', 'actions/upload-pages-artifact@', 'actions/deploy-pages@'].map(s => text.indexOf(s))
  assert.ok(at.every((n, i) => n > (at[i - 1] ?? 0)), `out of order: ${at}`)
})

for (const name of ['link_add', 'link_override', 'link_delete', 'link_update_af']) {
  test(`${name} runs the tests before it commits`, () => {
    const text = workflow(name)
    const at = text.search(/npm run dev:build && npm test/)
    assert.ok(at > 0 && at < text.indexOf('uses: EndBug/add-and-commit@'))
  })
}
