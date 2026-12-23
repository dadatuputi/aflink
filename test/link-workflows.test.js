// The workflows that commit to master share one queue, and edit the link
// files through scripts/jq-in-place.sh.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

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
