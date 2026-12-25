// The workflows that commit to master share one queue, hold no more access than
// they need, and act on a link request only once it is approved and checked.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { gzipSync } from 'node:zlib'

import { decodeSubmission } from '../scripts/decode-submission.js'
import { issueField } from '../scripts/issue-fields.js'
import { isWebUrl } from '../scripts/is-web-url.js'
import { runScript, stepBlock } from './workflow-script.js'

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
  const at = ['getCollaboratorPermissionLevel', 'npm run dev:build && npm test', 'name: Apply the request to src/links', 'node scripts/scan-reputation.js', 'name: Stop on a flagged link', "if: needs.test.result != 'success'", 'scripts/commit-and-push.sh'].map(s => text.indexOf(s))
  assert.ok(at.every((n, i) => n > (at[i - 1] ?? 0)), `out of order: ${at}`)
})

// The jobs of a workflow by name; a job that lists no permissions has the workflow's
const jobs = name => {
  const [top, body] = workflow(name).split(/^jobs:\n/m)
  return Object.fromEntries(body.split(/^(?= {2}[\w-]+:\n)/m).slice(body.startsWith('  ') ? 0 : 1)
    .filter(job => /^ {2}[\w-]+:\n/.test(job))
    .map(job => [job.match(/^ {2}([\w-]+):/)[1], { text: job, access: job.match(/^ {4}permissions:.*\n(?: {6}.*\n)*/m)?.[0] ?? top.match(/^permissions:.*\n(?: {2}.*\n)*/m)[0] }]))
}

test('npm packages never run in a job that can write', () => {
  let installs = 0
  for (const file of all) {
    for (const [name, { text, access }] of Object.entries(jobs(file.slice(0, -4)))) {
      if (!/\bnpm (ci|install|run|test)\b|\bnpx\b/.test(text.replace(/#.*/g, ''))) continue
      installs++
      assert.doesNotMatch(access, /: write/, `${name} in ${file}`)
      assert.doesNotMatch(text, /MCP_REGISTRY_KEY|DEPLOY_KEY/, `${name} in ${file}`)
    }
  }
  assert.ok(installs >= 7, `only ${installs} jobs found`)
})

test('the sync pushes the commit it made, not one the tests could change', () => {
  const { prepare, test: tried, publish } = jobs('portal_sync')
  assert.match(prepare.text, /artifact: \$\{\{ steps\.upload\.outputs\.artifact-id \}\}/)
  for (const job of [tried, publish]) assert.match(job.text, /artifact-ids: \$\{\{ needs\.prepare\.outputs\.artifact \}\}/)
  assert.match(publish.text, /needs: \[prepare, test\]\n/)
})

test('commit-and-push.sh commits on master only, with the deploy key', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-and-push-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const git = (...args) => execFileSync('git', ['-C', `${dir}/work`, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim()
  fs.mkdirSync(`${dir}/bin`)
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', `${dir}/key`])
  const key = file => fs.readFileSync(`${dir}/${file}`, 'utf8')
  // ssh stands in for GitHub: notes the key and host file it is given, then runs git on the local remote
  fs.writeFileSync(`${dir}/bin/ssh`, `#!/bin/bash
    [[ $1 == -G ]] && exit
    { ssh-add -L; for a in "$@"; do [[ $a == UserKnownHostsFile=* ]] && cat "\${a#*=}"; done; echo "$*"; } > ${dir}/ssh
    exec git-receive-pack ${dir}/remote.git\n`, { mode: 0o755 })
  fs.writeFileSync(`${dir}/bin/curl`, `#!/bin/sh\necho '{"ssh_keys":["ssh-ed25519 HOSTKEY"]}'\n`, { mode: 0o755 })
  execFileSync('git', ['init', '-q', '--bare', '-b', 'master', `${dir}/remote.git`])
  execFileSync('git', ['init', '-q', '-b', 'master', `${dir}/work`])
  git('remote', 'add', 'origin', `${dir}/remote.git`)
  fs.writeFileSync(`${dir}/message`, 'Bot data\n')
  const commit = (value, env = {}) => {
    fs.writeFileSync(`${dir}/work/data.json`, value)
    for (const file of ['ssh', 'output']) fs.writeFileSync(`${dir}/${file}`, '')
    execFileSync(path.resolve('scripts/commit-and-push.sh'), [`${dir}/message`, 'data.json'], { cwd: `${dir}/work`, env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: `${dir}/output`, DEPLOY_KEY: key('key'), ...env }, stdio: 'pipe' })
    return git('ls-remote', 'origin', 'master').split('\t')[0]
  }
  git('commit', '-q', '--allow-empty', '-m', 'start')
  git('push', '-q', 'origin', 'master')
  const pushed = commit('1')
  assert.equal(pushed, git('rev-parse', 'HEAD'))
  assert.equal(git('log', '-1', '--format=%an'), 'github-actions[bot]')
  assert.ok(key('ssh').startsWith(key('key.pub').trim()))
  assert.match(key('ssh'), /^github\.com ssh-ed25519 HOSTKEY$/m)
  assert.match(key('ssh'), /StrictHostKeyChecking=yes.*git@github\.com .*'o\/r\.git'/)
  assert.equal(key('output'), 'committed=true\n')
  assert.equal(commit('1'), pushed)
  assert.equal(key('ssh') + key('output'), '', 'nothing changed, so nothing to push')

  assert.throws(() => commit('1b', { DEPLOY_KEY: '' }))
  assert.equal(key('output'), '', 'no key, so nothing saved')
  assert.equal(git('ls-remote', 'origin', 'master').split('\t')[0], pushed)

  git('checkout', '-q', '-b', 'feature')
  git('commit', '-q', '--allow-empty', '-m', 'unreviewed')
  assert.equal(commit('2'), pushed)
  assert.equal(key('ssh') + key('output'), '')
})

test('only the jobs that commit to master hold the deploy key', () => {
  for (const file of all) {
    for (const [name, { text, access }] of Object.entries(jobs(file.slice(0, -4)))) {
      const commits = /commit-and-push\.sh/.test(text)
      assert.equal(/secrets\.DEPLOY_KEY/.test(text), commits, `${name} in ${file}`)
      assert.equal(/name: master-bots\n/.test(text), commits, `${name} in ${file}`)
      if (commits) assert.doesNotMatch(access, /contents: write/, `${name} in ${file}`)
    }
  }
})

// Runs a step's shell block with stand-ins for the programs in `bin`
// and `tmp` in place of /tmp
function runStep(t, name, step, { bin = {}, env = {}, cwd, tmp = '/nonexistent' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'step-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  for (const [program, script] of Object.entries(bin)) fs.writeFileSync(`${dir}/${program}`, `#!/bin/bash\n${script}\n`, { mode: 0o755 })
  return execFileSync('bash', ['-eo', 'pipefail', '-c', stepBlock(name, step, 'run').replaceAll('/tmp/', `${tmp}/`)], {
    cwd, encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', GITHUB_SERVER_URL: 'https://github.com', ...env },
  })
}

test('a portal submission of any size the worker accepts is decoded', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'decode-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  // Random text does not compress, so the packed payload stays large
  const large = pack({ ...submission('index:manageApplications'), pad: randomBytes(150_000).toString('hex') })
  assert.ok(large.length > 128 * 1024)
  fs.writeFileSync(`${dir}/payload`, large)
  const say = runStep(t, 'portal_sync', 'Decode submission', {
    tmp: dir, bin: { curl: `cat ${dir}/payload` },
    env: { WORKER: 'https://worker.example.com', PAYLOAD: '', PAYLOAD_ID: 'a'.repeat(32), EXPECTED: '', GITHUB_ENV: `${dir}/env`, GITHUB_OUTPUT: `${dir}/output` },
  })
  assert.match(say, /Decoded \d+ links from index:manageApplications/)
})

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

test('the portal sync comment is inert and fits, however many links came in', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const title = '``` @octocat [x](https://example.com) <img src=x> | '
  const list = n => ({ afpCategorizedLinksDto: { links: { A: Array.from({ length: n }, (_, i) => ({ contentId: `c${i}`, title: title + i, link: `https://w${i}.example.com/?a|b` })) } } })
  const comment = count => {
    fs.writeFileSync(`${dir}/old.json`, JSON.stringify(list(0)))
    fs.writeFileSync(`${dir}/new.json`, JSON.stringify(list(count)))
    fs.writeFileSync(`${dir}/stats.txt`, execFileSync(process.execPath, ['scripts/af-import-stats.js', `${dir}/old.json`, `${dir}/new.json`]))
    // check-trust.js reads the links beside it
    for (const [name, data] of Object.entries({ links_af: list(count), links_other: { OTHER: [] }, links_unofficial: { UNOFFICIAL: [] }, links_override: [], links_descriptions: { descriptions: {} }, links_trust_allow: { allowed: [] } })) {
      fs.mkdirSync(`${dir}/src/links`, { recursive: true })
      fs.writeFileSync(`${dir}/src/links/${name}.json`, JSON.stringify(data))
    }
    fs.writeFileSync(`${dir}/check.mjs`, fs.readFileSync('scripts/check-trust.js', 'utf8').replaceAll('/tmp/', `${dir}/`).replaceAll("'./", `'${path.resolve('scripts')}/`))
    fs.writeFileSync(`${dir}/trust.md`, execFileSync(process.execPath, ['check.mjs'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] }))
    const [, script] = stepBlock('portal_sync', 'List links without a summary', 'run').match(/ -e '\n([\s\S]*)'/)
    execFileSync(process.execPath, ['--input-type=module', '-e', script.replace('/tmp/', `${dir}/`).replaceAll('"./', `"${process.cwd()}/`)], { cwd: dir })
    fs.mkdirSync(`${dir}/sync`, { recursive: true })
    for (const name of ['stats.txt', 'trust.md', 'missing.md']) fs.copyFileSync(`${dir}/${name}`, `${dir}/sync/${name}`)
    fs.writeFileSync(`${dir}/summary`, '')
    runStep(t, 'portal_sync', 'Open or update the pull request', {
      tmp: dir, bin: { gh: '[[ "$2" == list ]] && echo 5 || true' },
      env: { BRANCH: 'portal-sync', SOURCE: 'index:manageApplications', GITHUB_RUN_ID: '1', GITHUB_STEP_SUMMARY: `${dir}/summary` },
    })
    return { text: fs.readFileSync(`${dir}/comment.md`, 'utf8'), summary: fs.readFileSync(`${dir}/summary`, 'utf8') }
  }
  const small = comment(2)
  assert.equal(small.text, small.summary)
  const [, fence, rest] = small.text.match(/^```\n([\s\S]*?)^```\n([\s\S]*)$/m)
  assert.match(fence, /^2 links total: 2 added[\s\S]*octocat[^\n]*1 \(A\)\n$/)
  assert.match(rest, /Non-official domains \(2\)[\s\S]*2 new link\(s\) need a summary/)
  assert.doesNotMatch(rest.replace(/`[^`]*`/g, ''), /octocat|example|<img/)
  for (const row of rest.split('\n').filter(l => l.startsWith('|'))) assert.equal(row.split('|').length, 4, row)

  const big = comment(2000)
  assert.ok(big.text.length < 65536)
  assert.equal(big.text.match(/cut here/g).length, 3)
  assert.equal(big.text.match(/^```$/gm).length, 2)
  assert.match(big.text, /\nRun: https:\/\/github\.com\/o\/r\/actions\/runs\/1\n$/)
  assert.ok(big.summary.includes('| 1999`') || big.summary.includes('1999 (A)'))
})

test('the issue for a rejected sync fits too', async () => {
  const body = async guard => (await runScript('portal_sync', 'Open an issue for a rejected submission', { files: { '/tmp/guard.md': guard }, env: { SOURCE: 's' } })).calls[0][1].body
  assert.match(await body('one\ntwo\n'), /^one\ntwo\n\n\nRun: /)
  const big = await body('| row |\n'.repeat(9000))
  assert.ok(big.length < 65536)
  assert.match(big, /\| row \|\n\nCut here; [^\n]*\n\nRun: https/)
})
