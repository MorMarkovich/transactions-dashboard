import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canonicalTxnDate, txnKey, mergeSnapshots } from '../src/normalize.js'

const salary = (date, extra = {}) => ({
  'תאריך': date,
  'סכום': 12446,
  'תיאור': 'בנק פועלים משכורת',
  '_provider': 'discount',
  '_source_file': 'בנק דיסקונט (מור)',
  '_owner': 'משותף',
  ...extra,
})

test('canonicalTxnDate strips a legacy timestamp suffix', () => {
  assert.equal(canonicalTxnDate('2026-08-06T00:00:00'), '2026-08-06')
  assert.equal(canonicalTxnDate('2026-08-06'), '2026-08-06')
})

test('txnKey treats timestamp and plain-date rows as the same day', () => {
  assert.equal(txnKey(salary('2026-08-06T00:00:00')), txnKey(salary('2026-08-06')))
})

test('mergeSnapshots collapses duplicates already stored in the snapshot', () => {
  const { merged, added, removed } = mergeSnapshots(
    [salary('2026-08-06T00:00:00'), salary('2026-08-06')],
    [],
  )
  assert.equal(merged.length, 1)
  assert.equal(added, 0)
  assert.equal(removed, 1)
})

test('mergeSnapshots does not re-add a fresh row stored with a timestamp date', () => {
  const { merged, added } = mergeSnapshots(
    [salary('2026-08-06T00:00:00')],
    [salary('2026-08-06')],
  )
  assert.equal(merged.length, 1)
  assert.equal(added, 0)
})

test('identical-looking rows on different accounts both survive', () => {
  const charge = (source) => ({
    'תאריך': '2026-11-24',
    'סכום': -1800,
    'תיאור': 'חיוב זהה',
    '_provider': 'isracard',
    '_source_file': source,
  })
  const { merged, removed } = mergeSnapshots(
    [charge('ישראכרט (מור)'), charge('ישראכרט (שלי)')],
    [],
  )
  assert.equal(merged.length, 2)
  assert.equal(removed, 0)
})

test('legacy joint Isracard copy of a personal-card row is dropped, personal kept', () => {
  const charge = (source, owner) => ({
    'תאריך': '2026-08-26',
    'סכום': -1250,
    'תיאור': 'L.B.Y GROUP (תשלום 1/2)',
    '_provider': 'isracard',
    '_source_file': source,
    '_owner': owner,
  })
  // Joint copy stored first — order must not decide which row survives.
  const { merged, removed } = mergeSnapshots(
    [charge('ישראכרט (joint)', 'joint'), charge('ישראכרט (מור)', 'מור')],
    [],
  )
  assert.equal(merged.length, 1)
  assert.equal(merged[0]['_source_file'], 'ישראכרט (מור)')
  assert.equal(removed, 1)
})

test('legacy joint Isracard row with no personal counterpart is kept', () => {
  const jointOnly = {
    'תאריך': '2026-08-20',
    'סכום': -99,
    'תיאור': 'חיוב ישן',
    '_provider': 'isracard',
    '_source_file': 'ישראכרט (joint)',
    '_owner': 'joint',
  }
  const { merged, removed } = mergeSnapshots([jointOnly], [])
  assert.equal(merged.length, 1)
  assert.equal(removed, 0)
})
