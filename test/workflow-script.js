// Runs the github-script step of a workflow against a stand-in for GitHub.
import fs from 'node:fs'
import { createRequire } from 'node:module'

const AsyncFunction = (async () => {}).constructor

// The indented block after `key: |` in the step called `step`
export function stepBlock(workflow, step, key = 'script') {
  const lines = fs.readFileSync(`.github/workflows/${workflow}.yml`, 'utf8').split('\n')
  const from = lines.findIndex(l => l.trim() === `- name: ${step}`)
  const at = lines.findIndex((l, i) => i > from && l.trim() === `${key}: |`)
  if (from < 0 || at < 0) throw new Error(`no ${key} in "${step}" of ${workflow}.yml`)
  const indent = lines[at].search(/\S/)
  const end = lines.findIndex((l, i) => i > at && l.trim() && l.search(/\S/) <= indent)
  return lines.slice(at + 1, end < 0 ? undefined : end).map(l => l.slice(indent + 2)).join('\n')
}

// `files` stands in for /tmp, `api` for the reads. Returns the step's outputs
// and the writes it made to GitHub, as [method, arguments].
export async function runScript(workflow, step, { payload = {}, env = {}, files = {}, api = {} } = {}) {
  const outputs = {}, calls = []
  const read = name => {
    if (!(name in files)) throw new Error(`ENOENT ${name}`)
    return files[name]
  }
  const fake = { existsSync: name => name in files, readFileSync: read }
  const real = createRequire(import.meta.url)
  const rest = new Proxy({}, { get: (_, area) => new Proxy({}, { get: (_, method) => async args => {
    if (api[method]) return api[method](args)
    calls.push([method, args])
    return { data: {} }
  } }) })
  await new AsyncFunction('github', 'context', 'core', 'require', 'process', stepBlock(workflow, step))(
    { rest, paginate: async (method, args) => (await method(args)).data },
    { serverUrl: 'https://github.com', repo: { owner: 'o', repo: 'r' }, runId: 1, issue: { number: payload.issue?.number ?? 7 }, payload },
    { setOutput: (name, value) => { outputs[name] = value }, notice() {}, warning() {} },
    name => name === 'fs' ? fake : real(name),
    { env },
  )
  return { outputs, calls }
}
