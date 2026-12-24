// The workflows that commit to master share one queue, hold no more access than
// they need, and act on a link request only once it is approved and checked.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { gzipSync } from 'node:zlib'

import { decodeSubmission } from '../scripts/decode-submission.js'
import { issueField } from '../scripts/issue-fields.js'
import { isWebUrl } from '../scripts/is-web-url.js'

const workflow = name => fs.readFileSync(`.github/workflows/${name}.yml`, 'utf8')

const all = fs.readdirSync('.github/workflows').filter(f => f.endsWith('.yml'))

test('every workflow that commits to master waits its turn', () => {
  const committing = all.filter(f => /commit-and-push\.sh/.test(workflow(f.slice(0, -4))))
  assert.ok(committing.length >= 4)
  for (const file of committing) {
    const text = workflow(file.slice(0, -4))
    assert.match(text, /concurrency:\n +group: master-commits\n +queue: max\n/, file)
    assert.match(text, /uses: actions\/checkout@\S+ # v\S+\n +with:\n +ref: /, file)
  }
})

test('every workflow says what its token may do, and pins its actions to a commit', () => {
  for (const file of all) {
    const text = workflow(file.slice(0, -4))
    assert.match(text, /^permissions:/m, file)
    for (const [, use] of text.matchAll(/uses: (\S+)/g)) {
      if (!use.startsWith('./')) assert.match(use, /@[0-9a-f]{40}$/, `${file}: ${use}`)
    }
  }
})

test('a link request is approved, scanned and tested before it is committed', () => {
  const text = workflow('link_request')
  assert.match(text, /if \(reason !== 'completed'\) return refuse/)
  assert.match(text, /\['admin', 'write'\]\.includes\(data\.permission\)/)
  const at = ['getCollaboratorPermissionLevel', 'scripts/link-request.js "$REQUEST"', 'node scripts/scan-reputation.js', 'name: Stop on a flagged link', 'npm run dev:build && npm test', 'scripts/commit-and-push.sh'].map(s => text.indexOf(s))
  assert.ok(at.every((n, i) => n > (at[i - 1] ?? 0)), `out of order: ${at}`)
})

test('commit-and-push.sh commits on master only', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-and-push-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const git = (...args) => execFileSync('git', ['-C', `${dir}/work`, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim()
  fs.mkdirSync(`${dir}/bin`)
  fs.writeFileSync(`${dir}/bin/gh`, '#!/bin/sh\n', { mode: 0o755 })   // stands in for `gh auth setup-git`
  execFileSync('git', ['init', '-q', '--bare', '-b', 'master', `${dir}/remote.git`])
  execFileSync('git', ['init', '-q', '-b', 'master', `${dir}/work`])
  git('remote', 'add', 'origin', `${dir}/remote.git`)
  fs.writeFileSync(`${dir}/message`, 'Bot data\n')
  const commit = value => {
    fs.writeFileSync(`${dir}/work/data.json`, value)
    execFileSync(path.resolve('scripts/commit-and-push.sh'), [`${dir}/message`, 'data.json'], { cwd: `${dir}/work`, env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}` }, stdio: 'pipe' })
    return git('ls-remote', 'origin', 'master').split('\t')[0]
  }
  git('commit', '-q', '--allow-empty', '-m', 'start')
  git('push', '-q', 'origin', 'master')
  const pushed = commit('1')
  assert.equal(pushed, git('rev-parse', 'HEAD'))
  assert.equal(git('log', '-1', '--format=%an'), 'github-actions[bot]')

  git('checkout', '-q', '-b', 'feature')
  git('commit', '-q', '--allow-empty', '-m', 'unreviewed')
  assert.equal(commit('2'), pushed)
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
