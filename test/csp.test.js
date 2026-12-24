// The policy allows the templates' own scripts and no others.
import test from 'node:test'
import assert from 'node:assert/strict'

import { addCsp, OURS } from '../scripts/csp.js'

test('a script that came in with the content gets no hash', () => {
  const page = own => addCsp(`<head><meta charset="utf-8"></head>${own}<script>evil()</script><script data-ours="guess">evil()</script>`)
  const html = page(`<script data-ours="${OURS}">fine()</script>`)
  assert.equal(html.match(/'sha256-/g).length, 1)
  assert.ok(!html.includes(OURS))
  assert.ok(html.includes('<script data-cfasync="false">fine()'), 'Rocket Loader leaves it alone')
  assert.ok(!page('').includes("'sha256-"))
})
