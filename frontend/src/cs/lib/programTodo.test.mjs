import test from 'node:test'
import assert from 'node:assert/strict'
import { getStep2GuardWarning } from './programTodo.ts'

test('tidak ada peringatan jika Pesan 2 sudah jatuh tempo', () => {
  const warn = getStep2GuardWarning({
    step1SentAt: '2026-12-08 09:00:00',
    step2SentAt: null,
    step2OffsetDays: 3,
    flowStatus: 'p1_sent',
    isDue: true,
    nextDueOn: '2026-12-11',
  })
  assert.equal(warn, null)
})

test('tidak ada peringatan jika Pesan 2 sudah pernah terkirim', () => {
  const warn = getStep2GuardWarning({
    step1SentAt: '2026-12-08 09:00:00',
    step2SentAt: '2026-12-11 10:00:00',
    step2OffsetDays: 3,
    flowStatus: 'p2_sent',
    isDue: false,
    nextDueOn: null,
  })
  assert.equal(warn, null)
})

test('peringatan muncul jika Pesan 1 belum terkirim', () => {
  const warn = getStep2GuardWarning({
    step1SentAt: null,
    step2SentAt: null,
    step2OffsetDays: 3,
    flowStatus: 'belum',
    isDue: false,
    nextDueOn: null,
  })
  assert.ok(warn)
  assert.equal(warn.reason, 'p1_unsent')
  assert.match(warn.title, /Pesan 1 belum terkirim/i)
})

test('peringatan muncul jika Pesan 1 baru dikirim dan Pesan 2 belum jatuh tempo', () => {
  const warn = getStep2GuardWarning({
    step1SentAt: '2026-12-11 13:05:00',
    step2SentAt: null,
    step2OffsetDays: 3,
    flowStatus: 'p1_sent',
    isDue: false,
    nextDueOn: '2026-12-14',
  })
  assert.ok(warn)
  assert.equal(warn.reason, 'p2_not_due')
  assert.match(warn.body, /11 Des 2026 13:05/)
  assert.match(warn.body, /14 Des 2026/)
})

test('peringatan muncul jika customer sudah membalas Pesan 1', () => {
  const warn = getStep2GuardWarning({
    step1SentAt: '2026-12-11 10:00:00',
    step2SentAt: null,
    step2OffsetDays: 3,
    flowStatus: 'replied',
    isDue: false,
    nextDueOn: null,
  })
  assert.ok(warn)
  assert.equal(warn.reason, 'already_replied')
  assert.match(warn.title, /sudah membalas/i)
})
