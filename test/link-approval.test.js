// What a maintainer is shown on a link request, and that only what was shown
// can be applied.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { runScript } from './workflow-script.js'

const A = 'a'.repeat(64), B = 'b'.repeat(64)
const bot = { login: 'github-actions[bot]', type: 'Bot' }
const time = at => `2026-01-01T00:${at}:00Z`
const comment = (body, at, { user = bot, edited = at } = {}) => ({ id: at, html_url: `https://example.com/${at}`, body, user, created_at: time(at), updated_at: time(edited) })
const shown = digest => `<!-- link-request ${digest} -->\n🔎`
const approved = async comments => (await runScript('link_request', 'Read what the approver was shown', {
  payload: { issue: { number: 7, closed_at: '2026-01-01T00:30:00Z' } },
  api: { listComments: () => ({ data: comments }) },
})).outputs.digest

test('a check counts only as it stood 5 minutes before the closing', async () => {
  assert.equal(await approved([]), '')
  assert.equal(await approved([comment(shown(A), 29), comment('✅ **Link added.**', 29)]), A, 'a first check needs no wait')
  assert.equal(await approved([comment(shown(A), 10, { edited: 25 })]), A, 'edited long enough before the closing')
  assert.equal(await approved([comment(shown(A), 10, { edited: 26 })]), '', 'edited minutes before the closing')
  assert.equal(await approved([comment(shown(A), 10, { edited: 31 })]), '', 'edited after the closing')
  assert.equal(await approved([comment(shown(A), 31)]), '', 'posted after the closing')
  assert.equal(await approved([comment(shown('refused'), 10)]), '', 'cannot be applied')
  for (const user of [{ login: 'someone', type: 'User' }, { login: 'other[bot]', type: 'Bot' }, null]) {
    assert.equal(await approved([comment(shown(A), 10, { user })]), '', 'forged')
  }
  // Issues opened when each check was a comment of its own
  assert.equal(await approved([comment(shown(A), 10), comment(shown(B), 25)]), B)
  assert.equal(await approved([comment(shown(A), 10), comment(shown(B), 27)]), '')
})

const screen = (files, comments = []) => runScript('link_screen', 'Report on the issue', { files, api: { listComments: () => ({ data: comments }) } }).then(({ calls }) => calls)
const preview = files => screen(files)
  .then(([[method, { body }]]) => { assert.equal(method, 'createComment'); return body })

test('the check comment carries the change, the verdict and the digest', async () => {
  const request = { done: 'Link added', summary: '**Add** `T`', digest: A, url: 'https://example.com/' }
  const body = await preview({ '/tmp/request.json': JSON.stringify(request), '/tmp/reputation_verdict.md': 'VERDICT' })
  assert.ok(body.startsWith(shown(A)))
  assert.match(body, /\*\*Add\*\* `T`\n\nVERDICT/)
  assert.equal(await approved([comment(body, 10)]), A)
  const refused = await preview({ '/tmp/request.json': JSON.stringify({ error: 'no Link ID was given' }) })
  assert.match(refused, /^<!-- link-request refused -->\n❌ \*\*This request cannot be applied:\*\* no Link ID was given\./)
  assert.equal(await approved([comment(refused, 10)]), '')
  // A scan that left no verdict must not leave an approvable comment
  await assert.rejects(preview({ '/tmp/request.json': JSON.stringify(request) }))
})

const safe = url => `✅ **Link check: safe.** \`${url}\` has no listings.\n\nReports: ${url}`
const request = (digest, summary, verdict = safe('u')) => ({
  '/tmp/request.json': JSON.stringify({ summary: `**Add** \`T\`\n- Summary: \`${summary}\`\n- .mil only: No`, digest, url: 'u' }),
  '/tmp/reputation_verdict.md': verdict,
})

test('after an edit the bot edits its check and posts only what changed', async () => {
  const first = comment(await preview(request(A, 'old')), 10)
  const calls = await screen(request(B, 'new', safe('v')), [comment('hello', 9, { user: null }), first])
  assert.deepEqual(calls.map(([method]) => method), ['updateComment', 'createComment'])
  assert.equal(calls[0][1].comment_id, 10)
  assert.ok(calls[0][1].body.startsWith(shown(B)))
  const note = calls[1][1].body
  assert.match(note, /\(https:\/\/example\.com\/10\)/)
  assert.equal(note.match(/```diff\n([\s\S]*?)\n```/)[1], '- - Summary: `old`\n+ - Summary: `new`')
  assert.doesNotMatch(note, /link-request/, 'never read as a check')

  const flagged = await screen(request(A, 'old', '⚠️ **Link check: flagged.** `u`'), [first])
  assert.match(flagged[1][1].body, /\n- ✅ \*\*Link check: safe\.\*\*\n\+ ⚠️ \*\*Link check: flagged\.\*\*\n/)
  const sameLink = await screen(request(B, 'old'), [first])
  assert.ok(sameLink[0][1].body.startsWith(shown(B)))
  assert.match(sameLink[1][1].body, /what it would do is the same/)
  assert.doesNotMatch(sameLink[1][1].body, /```/)
})

test('checking an unchanged request again writes nothing', async () => {
  const body = await preview(request(A, 'old'))
  assert.deepEqual(await screen(request(A, 'old'), [comment(body.replace('runs/1)', 'runs/2)'), 10)]), [])
})

test('the bot never edits a comment that is not its check', async () => {
  const calls = await screen(request(A, 'old'), [comment(shown(B), 10, { user: { login: 'someone', type: 'User' } }), comment('✅ **Link added.**', 11)])
  assert.deepEqual(calls.map(([method]) => method), ['createComment'])
})

const report = (env, files = {}) => runScript('link_request', 'Report on the issue', {
  env: { SUCCEEDED: 'false', COMMITTED: 'false', FLAGGED: 'false', UNSCANNED: 'false', UNSEEN: '', ...env },
  files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])),
}).then(({ calls }) => ({ body: calls[0][1].body, reopened: calls.some(([m, a]) => m === 'update' && a.state === 'open') }))

test('every result names the link, and the issue reopens only if nothing was saved', async () => {
  const request = { done: 'Link updated', summary: '**Change** `T`' }
  const done = await report({ SUCCEEDED: 'true', COMMITTED: 'true', UNSCANNED: 'true' }, { '/tmp/request.json': request, '/tmp/reputation_verdict.md': 'NOT CHECKED' })
  assert.match(done.body, /Link updated[\s\S]*\*\*Change\*\* `T`[\s\S]*NOT CHECKED/)
  assert.equal(done.reopened, false)
  const late = await report({ COMMITTED: 'true' }, { '/tmp/request.json': request })
  assert.match(late.body, /change is saved[\s\S]*`T`/)
  assert.equal(late.reopened, false)
  const unseen = await report({ UNSEEN: 'true' }, { '/tmp/request.json': { ...request, error: 'not checked' } })
  assert.match(unseen.body, /Not done:\*\* not checked[\s\S]*at least 5 minutes after/)
  assert.doesNotMatch(unseen.body, /`T`/, 'the check shows it already')
  const flagged = await report({ FLAGGED: 'true' }, { '/tmp/request.json': request, '/tmp/reputation_verdict.md': 'UNSAFE' })
  assert.match(flagged.body, /UNSAFE[\s\S]*`T`/)
  assert.match((await report({ SUCCEEDED: 'true' }, { '/tmp/request.json': request })).body, /Not done/)
  const failed = await report({}, {})
  assert.match(failed.body, /a step failed/)
  for (const r of [unseen, flagged, failed]) assert.equal(r.reopened, true)
})

test('the script applies a request only with the digest that was shown', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'link-request-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  for (const part of ['scripts', 'search_worker/src', 'src/includes/js', 'src/links/links_trust_allow.json', 'package.json']) fs.cpSync(part, path.join(dir, part), { recursive: true })
  for (const [name, data] of Object.entries({
    links_other: { OTHER: [] },
    links_unofficial: { UNOFFICIAL: [{ title: 'Guide', link: 'https://guide.example.com', contentId: 'u1' }] },
    links_af: { afpCategorizedLinksDto: { links: {} } },
    links_override: [],
    links_descriptions: { descriptions: {} },
  })) fs.writeFileSync(path.join(dir, `src/links/${name}.json`), JSON.stringify(data))
  const read = name => fs.readFileSync(path.join(dir, `src/links/${name}.json`), 'utf8')
  const run = (env, ...flags) => {
    fs.writeFileSync(`${dir}/output`, '')
    const { status } = spawnSync(process.execPath, ['scripts/link-request.js', 'delete', ...flags], {
      cwd: dir, env: { ...process.env, BODY: '### Link ID\n\nu1', ISSUE: '7', TMPDIR: dir, GITHUB_OUTPUT: `${dir}/output`, ...env },
    })
    return { status, output: fs.readFileSync(`${dir}/output`, 'utf8'), request: JSON.parse(fs.readFileSync(`${dir}/request.json`, 'utf8')) }
  }
  const before = read('links_unofficial')
  const { status, request: { digest } } = run({}, '--preview')
  assert.equal(status, 0)
  for (const PREVIEWED of ['', A]) {
    const refused = run({ PREVIEWED })
    assert.equal(refused.status, 1)
    assert.match(refused.output, /^unseen=true$/m)
    assert.match(refused.request.error, /has not been checked/)
  }
  assert.equal(read('links_unofficial'), before)
  assert.equal(run({ PREVIEWED: digest }).status, 0)
  assert.ok(!read('links_unofficial').includes('u1'))
  assert.match(fs.readFileSync(`${dir}/commit-msg.txt`, 'utf8'), /^Delete link: Guide\n[\s\S]*Issue: #7/)
})

test('the live comment names each change of a request, as inert text', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-'))
  const cwd = process.cwd()
  t.after(() => { process.chdir(cwd); fs.rmSync(dir, { recursive: true }) })
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim()
  git('init', '-q')
  git('commit', '-q', '--allow-empty', '-m', 'start')
  const start = git('rev-parse', 'HEAD')
  for (const m of ['Add link: @octocat `x`\n\nIssue: #7', 'Update analytics data', 'Update link: T\n\nIssue: #7']) git('commit', '-q', '--allow-empty', '-m', m)
  process.chdir(dir)
  fs.mkdirSync(`${dir}/.github/workflows`, { recursive: true })
  fs.copyFileSync(`${cwd}/.github/workflows/build.yml`, `${dir}/.github/workflows/build.yml`)
  const { calls } = await runScript('build', 'Comment on each request in this deploy', {
    env: { GITHUB_WORKSPACE: cwd, PAGE_URL: 'https://example.com/' },
    api: { listWorkflowRuns: () => ({ data: { workflow_runs: [{ head_sha: start }] } }) },
  })
  assert.deepEqual(calls.map(([, a]) => [a.issue_number, a.body]), [[7, "🚀 **Now live** on https://example.com/: `Update link: T`, `Add link: @octocat 'x'`"]])
})
