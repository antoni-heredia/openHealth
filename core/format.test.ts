import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clock } from './format.ts'

test('clock', () => {
  assert.equal(clock(75), '1:15')
  assert.equal(clock(3725), '1:02:05')
  assert.equal(clock(-3), '0:00')
})
