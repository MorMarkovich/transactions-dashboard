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

test('joint cleanup does not copy identity tags onto the personal row', () => {
  const base = {
    'תאריך': '2026-08-26',
    'סכום': -1250,
    'תיאור': 'L.B.Y GROUP (תשלום 1/2)',
    '_provider': 'isracard',
  }
  const joint = { ...base, '_source_file': 'ישראכרט (joint)', '_owner': 'joint' }
  const personal = { ...base, '_source_file': 'ישראכרט (מור)' } // no _owner stored
  const fresh = { ...base, '_source_file': 'ישראכרט (מור)', '_owner': 'מור' }
  const { merged, added, removed } = mergeSnapshots([joint, personal], [fresh])
  assert.equal(merged.length, 1)
  assert.equal(added, 0)
  assert.equal(removed, 1)
  assert.equal(merged[0]['_owner'], 'מור')
})

test('rows differing only in card suffix or billing cycle both survive', () => {
  const charge = (extra) => ({
    'תאריך': '2026-11-24',
    'סכום': -1800,
    'תיאור': 'חיוב זהה',
    '_provider': 'isracard',
    '_source_file': 'ישראכרט (מור)',
    ...extra,
  })
  const bySuffix = mergeSnapshots(
    [charge({ 'ארבע ספרות אחרונות': '1234' }), charge({ 'ארבע ספרות אחרונות': '5678' })],
    [],
  )
  assert.equal(bySuffix.merged.length, 2)
  const byCycle = mergeSnapshots(
    [charge({ 'תאריך_חיוב': '2026-12-02' }), charge({ 'תאריך_חיוב': '2027-01-02' })],
    [],
  )
  assert.equal(byCycle.merged.length, 2)
})
