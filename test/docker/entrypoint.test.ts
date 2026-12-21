// Unit test for the entrypoint's privilege decision. The filesystem and
// privilege-drop behavior itself is verified in the CI smoke test (it needs a
// real container); this covers the branch that decides whether to act at all.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dropRoot, plan } from '../../docker/entrypoint.ts'

test('root repairs ownership and drops privileges', () => {
  assert.deepEqual(plan(0), { chown: true, drop: true })
})

test('a non-root uid does neither — it cannot, and must not crash trying', () => {
  assert.deepEqual(plan(1000), { chown: false, drop: false })
  assert.deepEqual(plan(65534), { chown: false, drop: false })
  // process.getuid does not exist on platforms without uids, so the call site
  // reads `process.getuid?.()` and can hand this an undefined. Not root either.
  assert.deepEqual(plan(undefined), { chown: false, drop: false })
})

test('a platform-assigned random uid is treated as non-root', () => {
  assert.deepEqual(plan(1000670000), { chown: false, drop: false })
})

// setgid leaves the extra groups alone: the server ran as uid 1000 and still
// belonged to group 0. They must go first, while it is still root.
test('dropping root gives up its groups too, before the uid', () => {
  const calls: unknown[] = []
  const record = (name: string) => (id: unknown) => calls.push([name, id])
  dropRoot({ setgroups: record('setgroups'), setgid: record('setgid'), setuid: record('setuid') })
  assert.deepEqual(calls, [
    ['setgroups', [1000]],
    ['setgid', 1000],
    ['setuid', 1000],
  ])
})
