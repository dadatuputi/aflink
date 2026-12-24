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
import { stepBlock } from './workflow-script.js'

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

test('commit-and-push.sh commits on master only, then starts the deploy', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-and-push-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const git = (...args) => execFileSync('git', ['-C', `${dir}/work`, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim()
  fs.mkdirSync(`${dir}/bin`)
  // Stands in for gh: notes its arguments, and fails a dispatch if told to
  fs.writeFileSync(`${dir}/bin/gh`, `#!/bin/sh\necho "$*" >> ${dir}/gh\ncase "$1" in api) exit \${DISPATCH_STATUS:-0};; esac\n`, { mode: 0o755 })
  execFileSync('git', ['init', '-q', '--bare', '-b', 'master', `${dir}/remote.git`])
  execFileSync('git', ['init', '-q', '-b', 'master', `${dir}/work`])
  git('remote', 'add', 'origin', `${dir}/remote.git`)
  fs.writeFileSync(`${dir}/message`, 'Bot data\n')
  const commit = (value, env = {}) => {
    fs.writeFileSync(`${dir}/work/data.json`, value)
    for (const file of ['gh', 'output']) fs.writeFileSync(`${dir}/${file}`, '')
    execFileSync(path.resolve('scripts/commit-and-push.sh'), [`${dir}/message`, 'data.json'], { cwd: `${dir}/work`, env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: `${dir}/output`, ...env }, stdio: 'pipe' })
    return git('ls-remote', 'origin', 'master').split('\t')[0]
  }
  git('commit', '-q', '--allow-empty', '-m', 'start')
  git('push', '-q', 'origin', 'master')
  const pushed = commit('1')
  assert.equal(pushed, git('rev-parse', 'HEAD'))
  assert.equal(git('log', '-1', '--format=%an'), 'github-actions[bot]')
  const read = file => fs.readFileSync(`${dir}/${file}`, 'utf8')
  assert.equal(read('gh'), 'auth setup-git\napi repos/o/r/dispatches -f event_type=build\n')
  assert.equal(read('output'), 'committed=true\n')
  assert.equal(commit('1'), pushed)
  assert.equal(read('gh') + read('output'), '', 'nothing changed, so nothing to deploy')

  // A push that went through counts, whatever happens to the deploy
  assert.throws(() => commit('1b', { DISPATCH_STATUS: '1' }))
  assert.equal(read('output'), 'committed=true\n')
  const saved = git('rev-parse', 'HEAD')
  assert.equal(git('ls-remote', 'origin', 'master').split('\t')[0], saved)

  git('checkout', '-q', '-b', 'feature')
  git('commit', '-q', '--allow-empty', '-m', 'unreviewed')
  assert.equal(commit('2'), saved)
  assert.equal(read('gh') + read('output'), '')
})

test('only commit-and-push.sh starts the deploy', () => {
  for (const file of all) assert.doesNotMatch(workflow(file.slice(0, -4)), /createDispatchEvent|\/dispatches/, file)
})

// Runs a step's shell block with stand-ins for the programs in `bin`
function runStep(t, name, step, { bin = {}, env = {}, cwd } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'step-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  for (const [program, script] of Object.entries(bin)) fs.writeFileSync(`${dir}/${program}`, `#!/bin/bash\n${script}\n`, { mode: 0o755 })
  return execFileSync('bash', ['-eo', 'pipefail', '-c', stepBlock(name, step, 'run')], {
    cwd, encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', GITHUB_SERVER_URL: 'https://github.com', ...env },
  })
}

test('the last worker deploy that finished decides whether an alert goes out', t => {
  // One commit per word, newest first, each with that conclusion
  const alert = conclusions => runStep(t, 'worker_deploy_check', 'Find the last deploy and report a failed one via Pushover', {
    env: { CHECK: 'Workers Builds: aflink-autocomplete', PUSHOVER_TOKEN: 'T', PUSHOVER_USER: 'U' },
    bin: {
      curl: 'printf "ALERT %s " "$@"',
      gh: `while [[ "$1" != *repos/* ]]; do shift; done
        if [[ "$1" == *"/commits?"* ]]; then printf '%s\\n' ${conclusions.map((c, i) => `${i}-${c}`).join(' ')}; exit; fi
        [[ "$*" == *"check_name=Workers Builds: aflink-autocomplete"* ]] || exit 1
        sha=\${1%/check-runs}; c=\${sha##*-}
        [[ $c == none ]] && json='{"check_runs":[]}' || json='{"check_runs":[{"conclusion":"'$c'"}]}'
        jq -r "\${@: -1}" <<< "$json"`,
    },
  })
  assert.doesNotMatch(alert(['none', 'skipped', 'success', 'failure']), /ALERT/)
  assert.match(alert(['none', 'skipped', 'failure', 'success']), /ALERT[\s\S]*Last deploy check: failure\.[\s\S]*commit\/2-failure\/checks/)
  assert.match(alert(['timed_out']), /ALERT/)
  assert.match(alert(['none']), /Last deploy check: missing\.[\s\S]*commits\/master/)
})

test('the screenshots job takes only the files it expects out of the artifact', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'images-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const write = (file, text) => { fs.mkdirSync(path.dirname(`${dir}/${file}`), { recursive: true }); fs.writeFileSync(`${dir}/${file}`, text) }
  const files = ['src/includes/img/a.png', '.github/demo.gif', 'scripts/tutorial-screenshots/browsers.json']
  for (const file of [...files, 'src/includes/img/b.png', 'scripts/commit-and-push.sh']) write(`repo/${file}`, 'old')
  for (const file of [...files, 'src/includes/img/new.png', 'scripts/commit-and-push.sh', '.git/hooks/pre-commit']) write(`images/${file}`, 'new')
  fs.symlinkSync('/etc/hostname', `${dir}/images/src/includes/img/b.png`)
  execFileSync('git', ['init', '-q', `${dir}/repo`])
  execFileSync('git', ['-C', `${dir}/repo`, 'add', '.'])
  runStep(t, 'tutorial-screenshots', 'Copy in the images', { cwd: `${dir}/repo`, env: { RUNNER_TEMP: dir } })
  const changed = execFileSync('git', ['-C', `${dir}/repo`, 'status', '--porcelain'], { encoding: 'utf8' }).split('\n').filter(l => /^.M|^\?/.test(l)).map(l => l.slice(3))
  assert.deepEqual(changed.sort(), [...files].sort())
  assert.ok(!fs.existsSync(`${dir}/repo/.git/hooks/pre-commit`))
  assert.match(workflow('tutorial-screenshots'), /name: images\n +path: \$\{\{ runner\.temp \}\}\/images\n/)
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
