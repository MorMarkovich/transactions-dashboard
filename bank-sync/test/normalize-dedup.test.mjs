import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canonicalTxnDate, txnKey, mergeSnapshots, normalizeTxn } from '../src/normalize.js'
import { applyIncomeMonthShift } from '../src/income.js'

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

test('normalizeTxn stamps the card last-four from the raw accountNumber', () => {
  const raw = { date: '2026-12-05T00:00:00', processedDate: '2026-12-10T00:00:00',
    chargedAmount: -42, description: 'חנות', accountNumber: '123456782478' }
  const t = normalizeTxn(raw, 'isracard', new Map())
  assert.equal(t['ארבע ספרות אחרונות'], '2478')
  // The full number is never stored on the row.
  assert.equal(t['_card_source_id'], undefined)
  assert.ok(!JSON.stringify(t).includes('12345678'))
})

test('normalizeTxn suffix: masked/short numbers, bank rows and missing numbers', () => {
  const base = { date: '2026-12-05T00:00:00', chargedAmount: -42, description: 'חנות' }
  const masked = normalizeTxn({ ...base, accountNumber: '****9688' }, 'isracard', new Map())
  assert.equal(masked['ארבע ספרות אחרונות'], '9688')
  const short = normalizeTxn({ ...base, accountNumber: '123' }, 'isracard', new Map())
  assert.equal(short['ארבע ספרות אחרונות'], undefined)
  const none = normalizeTxn(base, 'isracard', new Map())
  assert.equal(none['ארבע ספרות אחרונות'], undefined)
  // A bank account number is not a card suffix — bank rows are never stamped.
  const bank = normalizeTxn({ ...base, accountNumber: '123456789' }, 'discount', new Map())
  assert.equal(bank['ארבע ספרות אחרונות'], undefined)
})

test('income-shifted card credit re-syncs onto its stored row, not a duplicate', () => {
  // A positive card credit with no salary keyword: only SALARY_MIN opts it
  // into the income shift. After the first sync its stored billing date is
  // the synthetic 1st of the attributed month; the fresh scrape carries the
  // real billing date. The two must still merge into one row.
  const base = {
    'תאריך': '2026-12-28', 'סכום': 5000, 'תיאור': 'העברה נכנסת',
    '_provider': 'isracard', '_source_file': 'ישראכרט (מור)', '_owner': 'מור',
    '_is_bank_row': false, 'ארבע ספרות אחרונות': '2478',
  }
  const stored = { ...base, 'תאריך_חיוב': '2027-01-01', 'חודש_חיוב': '01/2027',
    'חודש': '01/2027', '_income_shifted': true }
  const fresh = { ...base, 'תאריך_חיוב': '2026-12-31', 'חודש_חיוב': '12/2026', 'חודש': '12/2026' }
  const { merged, added } = mergeSnapshots([stored], [fresh])
  assert.equal(added, 0)
  assert.equal(merged.length, 1)
  // runSync shifts after merging; the surviving row stays single and shifted.
  applyIncomeMonthShift(merged, { direction: 'next', salaryMin: 1000 })
  assert.equal(merged.length, 1)
  assert.equal(merged[0]['_income_shifted'], true)
  assert.equal(merged[0]['תאריך_חיוב'], '2027-01-01')
})

test('unshifted card credits in different billing cycles both survive', () => {
  const credit = (bill) => ({
    'תאריך': '2026-12-28', 'סכום': 5000, 'תיאור': 'העברה נכנסת',
    '_provider': 'isracard', '_source_file': 'ישראכרט (מור)', '_is_bank_row': false,
    'תאריך_חיוב': bill,
  })
  const { merged, added } = mergeSnapshots([credit('2026-12-31')], [credit('2027-01-31')])
  assert.equal(merged.length, 2)
  assert.equal(added, 1)
})

test('mergeSnapshots backfills the suffix onto a stored row that lacks it', () => {
  const stored = { 'תאריך': '2026-11-24', 'סכום': -1800, 'תיאור': 'חיוב',
    '_provider': 'isracard', '_source_file': 'ישראכרט (מור)' }
  const fresh = { ...stored, 'ארבע ספרות אחרונות': '2478' }
  const { merged, added } = mergeSnapshots([stored], [fresh])
  assert.equal(added, 0)
  assert.equal(merged.length, 1)
  assert.equal(merged[0]['ארבע ספרות אחרונות'], '2478')
})

test('mergeSnapshots stamps the account suffix onto stored rows the scrape does not reproduce', () => {
  // Shelly's December cycle: every scraped row came back stamped '9688',
  // but the cycle also holds a stored row the feed does not reproduce (an
  // imported statement row — the ₪39.90 grocery charge). It matched no
  // fresh row, so the pairwise backfill never reached it and its missing
  // suffix vetoed the whole cycle's label in the statement view. The
  // account's unanimous fresh suffix must reach it; a stored row from an
  // older cycle this run did not scrape stays untouched.
  const shelly = { '_provider': 'isracard', '_source_file': 'ישראכרט (שלי)',
    '_owner': 'שלי', '_is_bank_row': false }
  const matchedStored = { ...shelly, 'תאריך': '2026-11-20', 'סכום': -350,
    'תיאור': 'סופר', 'תאריך_חיוב': '2026-12-02' }
  const orphan = { ...shelly, 'תאריך': '2026-11-12', 'סכום': -39.90,
    'תיאור': 'מחסני השוק- ז\'בוטינס', 'תאריך_חיוב': '2026-12-02' }
  const oldCycle = { ...shelly, 'תאריך': '2026-08-15', 'סכום': -80,
    'תיאור': 'חנות ישנה', 'תאריך_חיוב': '2026-09-02' }
  const fresh = [{ ...matchedStored, 'ארבע ספרות אחרונות': '9688' }]
  const { merged, added } = mergeSnapshots([matchedStored, orphan, oldCycle], fresh)
  assert.equal(added, 0)
  assert.equal(merged.length, 3)
  const byDesc = Object.fromEntries(merged.map((t) => [t['תיאור'], t]))
  assert.equal(byDesc['סופר']['ארבע ספרות אחרונות'], '9688')
  assert.equal(byDesc['מחסני השוק- ז\'בוטינס']['ארבע ספרות אחרונות'], '9688')
  assert.equal(byDesc['חנות ישנה']['ארבע ספרות אחרונות'], undefined)
})

test('mergeSnapshots inherits no suffix when one source file serves two cards', () => {
  // A login returning two cards flattens both into one source file. The
  // fresh suffixes disagree, so nothing may be inherited: the stored
  // suffix-less row might belong to either card, and its cycle must stay
  // unlabeled rather than guess.
  const base = { '_provider': 'isracard', '_source_file': 'ישראכרט (שלי)',
    '_owner': 'שלי', '_is_bank_row': false, 'תאריך_חיוב': '2026-12-02' }
  const orphan = { ...base, 'תאריך': '2026-11-12', 'סכום': -39.90, 'תיאור': 'מחסני השוק' }
  const fresh = [
    { ...base, 'תאריך': '2026-11-20', 'סכום': -350, 'תיאור': 'סופר', 'ארבע ספרות אחרונות': '9688' },
    { ...base, 'תאריך': '2026-11-21', 'סכום': -120, 'תיאור': 'דלק', 'ארבע ספרות אחרונות': '1111' },
  ]
  const { merged } = mergeSnapshots([orphan], fresh)
  const row = merged.find((t) => t['תיאור'] === 'מחסני השוק')
  assert.equal(row['ארבע ספרות אחרונות'], undefined)
})
