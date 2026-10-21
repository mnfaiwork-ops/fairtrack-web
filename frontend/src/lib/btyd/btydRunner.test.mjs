// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/btyd/btydRunner.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

import { createLatestOnly, Superseded } from './btydRunner.ts'
import { withDerivedWriteLock } from '../derivedWriteLock.ts'

test('superseded ticket throws; the newest ticket passes (Review Focus 5)', () => {
  const runs = createLatestOnly()
  const first = runs.next()
  const second = runs.next()
  assert.equal(runs.isCurrent(first), false)
  assert.throws(() => runs.check(first), Superseded)
  assert.doesNotThrow(() => runs.check(second))
})

test('write lock runs callers one at a time, in call order, and survives a failure', async () => {
  const events = []
  const slow = name => async () => { events.push(`${name}:start`); await new Promise(r => setTimeout(r, 20)); events.push(`${name}:end`) }
  const a = withDerivedWriteLock(slow('cltv'))
  const b = withDerivedWriteLock(async () => { throw new Error('boom') })
  const c = withDerivedWriteLock(slow('btyd'))
  await a
  await assert.rejects(b, /boom/)
  await c
  assert.deepEqual(events, ['cltv:start', 'cltv:end', 'btyd:start', 'btyd:end'])
})
