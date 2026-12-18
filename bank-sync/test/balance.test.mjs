import test from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveAccountBalance, stampBalance, balanceObservations, latestBalances,
  checkBalanceContinuity,
} from '../src/balance.js'
import { mergeSnapshots } from '../src/normalize.js'
import { createProviderAdapter } from '../src/scrape.js'
import { scrapeAccountWithPending } from '../src/pending-runtime.js'

const SRC = 'בנק דיסקונט (מור)'
const bankRow = (date, amount, extra = {}) => ({
  'תאריך': date, 'סכום': amount, 'תיאור': 'תנועה',
  '_provider': 'discount', '_source_file': SRC, '_owner': 'מור', '_is_bank_row': true,
  ...extra,
})
const stamped = (date, amount, balance, asOf, extra = {}) =>
  bankRow(date, amount, { '_account_balance': balance, '_balance_as_of': asOf, ...extra })

// ── resolveAccountBalance ────────────────────────────────────────────────────

test('resolveAccountBalance: single balance-bearing account needs no match', () => {
  assert.equal(resolveAccountBalance([{ accountNumber: '123', balance: 5000 }], {}), 5000)
})

test('resolveAccountBalance: matches by the transaction account number', () => {
  const accounts = [
    { accountNumber: '111', balance: 100 },
    { accountNumber: '222', balance: 200 },
  ]
  assert.equal(resolveAccountBalance(accounts, { accountNumber: 222 }), 200)
  assert.equal(resolveAccountBalance(accounts, { accountNumber: '333' }), null)
})

test('resolveAccountBalance: multiple unmatched accounts are ambiguous → null', () => {
  const accounts = [
    { accountNumber: '111', balance: 100 },
    { accountNumber: '222', balance: 200 },
  ]
  assert.equal(resolveAccountBalance(accounts, {}), null)
})

test('resolveAccountBalance: no reported balance (cards) → null', () => {
  assert.equal(resolveAccountBalance([], {}), null)
  assert.equal(resolveAccountBalance(undefined, {}), null)
  assert.equal(resolveAccountBalance([{ accountNumber: '1', balance: NaN }], {}), null)
})

// ── observations ─────────────────────────────────────────────────────────────

test('balanceObservations: distinct sorted observations from bank rows only', () => {
  const txns = [
    stamped('2026-12-01', -100, 900, '2026-12-17T19:00:00.000Z'),
    stamped('2026-11-20', 5000, 1000, '2026-11-17T19:00:00.000Z'),
    stamped('2026-12-05', -50, 900, '2026-12-17T19:00:00.000Z'), // same observation again
    bankRow('2026-12-06', -10), // unstamped legacy row — ignored
    // a card row that somehow carries a stamp is not a bank observation
    { 'תאריך': '2026-12-06', 'סכום': -10, 'תיאור': 'x', '_provider': 'isracard', '_source_file': 'ישראכרט (מור)', '_is_bank_row': false, '_account_balance': 1, '_balance_as_of': '2026-12-17T19:00:00.000Z' },
  ]
  const obs = balanceObservations(txns)
  assert.deepEqual(obs.get(SRC), [
    { asOf: '2026-11-17T19:00:00.000Z', balance: 1000 },
    { asOf: '2026-12-17T19:00:00.000Z', balance: 900 },
  ])
  assert.equal(obs.has('ישראכרט (מור)'), false)
  assert.deepEqual(latestBalances(txns).get(SRC), { asOf: '2026-12-17T19:00:00.000Z', balance: 900 })
})

// ── continuity ───────────────────────────────────────────────────────────────

const T1 = '2026-11-17T19:00:00.000Z'
const T2 = '2026-12-17T19:00:00.000Z'

test('continuity: reconciling case — prev + window sum = current balance', () => {
  const txns = [
    stamped('2026-11-10', -999, 1000, T1), // dated before prev observation
    bankRow('2026-11-17', -555),            // ON prev date — already inside prev balance
    stamped('2026-11-20', 5000, -1300, T2), // salary in window
    bankRow('2026-12-03', -7200),           // rent in window
    bankRow('2026-12-17', -100),            // ON current date — inside current balance
    bankRow('2026-12-18', 777),             // after current observation — excluded
    { 'תאריך': '2026-12-01', 'סכום': -4242, 'תיאור': 'כרטיס', '_provider': 'isracard', '_source_file': 'ישראכרט (מור)', '_is_bank_row': false }, // other source — excluded
  ]
  const obs = balanceObservations(txns).get(SRC)
  const r = checkBalanceContinuity(txns, SRC, obs)
  assert.equal(r.status, 'ok')
  assert.equal(r.sum, -2300)
  assert.equal(r.count, 3)
  assert.equal(r.expected, -1300)
  assert.equal(r.diff, 0)
})

test('continuity: off-by-X case reports the exact difference', () => {
  const txns = [
    stamped('2026-11-10', 0, 1000, T1),
    stamped('2026-11-20', 5000, -1250, T2), // bank reports 50 more than the rows explain
    bankRow('2026-12-03', -7200),
    bankRow('2026-12-17', -100),
  ]
  const obs = balanceObservations(txns).get(SRC)
  const r = checkBalanceContinuity(txns, SRC, obs)
  assert.equal(r.status, 'mismatch')
  assert.equal(r.expected, -1300)
  assert.equal(r.diff, -50)
})

test('continuity: rounding tolerance — 0.04 passes, 0.06 does not', () => {
  const mk = (currBalance) => [
    stamped('2026-11-10', 0, 100, T1),
    stamped('2026-12-01', 0.1, currBalance, T2),
  ]
  const within = checkBalanceContinuity(mk(100.14), SRC, balanceObservations(mk(100.14)).get(SRC))
  assert.equal(within.status, 'ok')
  const beyond = checkBalanceContinuity(mk(100.16), SRC, balanceObservations(mk(100.16)).get(SRC))
  assert.equal(beyond.status, 'mismatch')
  assert.equal(beyond.diff, -0.06)
})

test('continuity: single observation (first sync with the feature) skips', () => {
  const txns = [stamped('2026-12-01', -100, 900, T2), bankRow('2026-12-02', 50)]
  const obs = balanceObservations(txns).get(SRC)
  const r = checkBalanceContinuity(txns, SRC, obs)
  assert.equal(r.status, 'single')
  assert.equal(r.curr.balance, 900)
})

test('continuity: no observations → none', () => {
  assert.equal(checkBalanceContinuity([bankRow('2026-12-01', 5)], SRC, []).status, 'none')
  assert.equal(balanceObservations([bankRow('2026-12-01', 5)]).size, 0)
})

// ── merge: balance pair is newest-wins for same-source rows ──────────────────

const storedRow = (extra = {}) => ({
  'תאריך': '2026-12-01', 'סכום': -100, 'תיאור': 'חיוב',
  '_provider': 'discount', '_source_file': SRC, '_owner': 'מור', '_is_bank_row': true,
  ...extra,
})

test('mergeSnapshots: a re-scrape moves the stored row to the newer balance', () => {
  const stored = storedRow({ '_account_balance': 1000, '_balance_as_of': T1 })
  const fresh = storedRow({ '_account_balance': 900, '_balance_as_of': T2 })
  const { merged, added } = mergeSnapshots([stored], [fresh])
  assert.equal(added, 0)
  assert.equal(merged.length, 1)
  assert.equal(merged[0]['_account_balance'], 900)
  assert.equal(merged[0]['_balance_as_of'], T2)
})

test('balanceObservations: a row’s previous pair counts as an observation', () => {
  const txns = [stamped('2026-12-05', -100, 900, T2, {
    '_previous_account_balance': 1000, '_previous_balance_as_of': T1,
  })]
  assert.deepEqual(balanceObservations(txns).get(SRC), [
    { asOf: T1, balance: 1000 },
    { asOf: T2, balance: 900 },
  ])
})

test('mergeSnapshots: consecutive syncs in one window keep the last two observations', () => {
  const A = '2026-12-03T10:00:00.000Z'
  const B = '2026-12-06T10:00:00.000Z'
  const C = '2026-12-09T10:00:00.000Z'
  const SRC2 = 'בנק דיסקונט (שלי)'
  const at = (date, amount, balance, asOf, source = SRC) => ({
    'תאריך': date, 'סכום': amount, 'תיאור': 'תנועה',
    '_provider': 'discount', '_source_file': source, '_owner': 'מור', '_is_bank_row': true,
    '_account_balance': balance, '_balance_as_of': asOf,
  })
  // Sync 1: balance 1000 as of Dec 3 (plus a second account, balance 500).
  const sync1 = [at('2026-12-01', -50, 1000, A), at('2026-12-05', -100, 1000, A),
    at('2026-12-02', -20, 500, A, SRC2)]
  // Sync 2, three days later, same scrape window: the same rows re-scraped
  // with balance 900 (450 on the other account). The Dec-3 observation must
  // survive as each row's previous pair, not be overwritten.
  const sync2 = mergeSnapshots(sync1, [at('2026-12-01', -50, 900, B), at('2026-12-05', -100, 900, B),
    at('2026-12-02', -20, 450, B, SRC2)]).merged
  assert.deepEqual(balanceObservations(sync2).get(SRC), [
    { asOf: A, balance: 1000 }, { asOf: B, balance: 900 },
  ])
  assert.deepEqual(balanceObservations(sync2).get(SRC2), [
    { asOf: A, balance: 500 }, { asOf: B, balance: 450 },
  ])
  const r = checkBalanceContinuity(sync2, SRC, balanceObservations(sync2).get(SRC))
  assert.equal(r.status, 'ok') // 1000 + (−100 on Dec 5) = 900
  assert.equal(r.count, 1)
  // Sync 3: balance 950 as of Dec 9, with one new row in between. History
  // rolls forward — the pair is now (900 → 950); the oldest stamp is gone.
  const sync3 = mergeSnapshots(sync2, [at('2026-12-01', -50, 950, C), at('2026-12-05', -100, 950, C),
    at('2026-12-08', 50, 950, C), at('2026-12-02', -20, 450, B, SRC2)]).merged
  assert.deepEqual(balanceObservations(sync3).get(SRC), [
    { asOf: B, balance: 900 }, { asOf: C, balance: 950 },
  ])
  const r3 = checkBalanceContinuity(sync3, SRC, balanceObservations(sync3).get(SRC))
  assert.equal(r3.status, 'ok') // 900 + (+50 on Dec 8) = 950
  assert.deepEqual(latestBalances(sync3).get(SRC), { asOf: C, balance: 950 })
})

test('mergeSnapshots: an older balance stamp never downgrades a newer one', () => {
  const stored = storedRow({ '_account_balance': 900, '_balance_as_of': T2 })
  const fresh = storedRow({ '_account_balance': 1000, '_balance_as_of': T1 })
  const { merged } = mergeSnapshots([stored], [fresh])
  assert.equal(merged[0]['_account_balance'], 900)
  assert.equal(merged[0]['_balance_as_of'], T2)
})

test('mergeSnapshots: unstamped stored row gains the stamp from a re-scrape', () => {
  const fresh = storedRow({ '_account_balance': 900, '_balance_as_of': T2 })
  const { merged, enriched } = mergeSnapshots([storedRow()], [fresh])
  assert.equal(merged[0]['_account_balance'], 900)
  assert.ok(enriched >= 1)
})

test('mergeSnapshots: balance-only change counts as enriched (snapshot gets saved)', () => {
  const stored = storedRow({ '_account_balance': 1000, '_balance_as_of': T1 })
  const fresh = storedRow({ '_account_balance': 950, '_balance_as_of': T2 })
  const { added, enriched } = mergeSnapshots([stored], [fresh])
  assert.equal(added, 0)
  assert.equal(enriched, 1)
})

test('mergeSnapshots: joint cleanup never copies a balance onto the personal row', () => {
  const charge = (source, owner, extra = {}) => ({
    'תאריך': '2026-08-26', 'סכום': -1250, 'תיאור': 'L.B.Y GROUP (תשלום 1/2)',
    '_provider': 'isracard', '_source_file': source, '_owner': owner, ...extra,
  })
  const joint = charge('ישראכרט (joint)', 'joint', { '_account_balance': 5, '_balance_as_of': T2 })
  const personal = charge('ישראכרט (מור)', 'מור')
  const { merged } = mergeSnapshots([joint, personal], [])
  assert.equal(merged.length, 1)
  assert.equal(merged[0]['_account_balance'], undefined)
})

// ── scrape threading ─────────────────────────────────────────────────────────

test('adapter captures per-account balances and still flattens transactions', async () => {
  const fakeScraper = {
    scrape: async () => ({
      success: true,
      accounts: [
        { accountNumber: '98765', balance: 4321.5, txns: [{ date: '2026-12-01', chargedAmount: -10, description: 'a' }] },
        { accountNumber: '2468', txns: [{ date: '2026-12-02', chargedAmount: -20, description: 'b' }] }, // card-style: no balance
      ],
    }),
    terminate: async () => {},
  }
  const adapter = createProviderAdapter(async () => ({
    createScraper: () => fakeScraper,
    CompanyTypes: { discount: 'discount' },
  }))
  const { transactions, accounts } = await adapter('discount', {}, {})
  assert.equal(transactions.length, 2)
  assert.deepEqual(accounts, [{ accountNumber: '98765', balance: 4321.5 }])
  // Flattening keeps the owning account's number on each raw txn (card rows
  // derive their last-four label from it in normalizeTxn).
  assert.equal(transactions[0].accountNumber, '98765')
  assert.equal(transactions[1].accountNumber, '2468')
})

test('pending-runtime plain path carries accounts and keeps pending off', async () => {
  let seenOptions
  const deps = {
    scrapeProviderDetailed: async (provider, credentials, options) => {
      seenOptions = options
      return { transactions: ['posted'], pending: null, accounts: [{ accountNumber: '1', balance: 10 }] }
    },
    readPendingCard: async () => { throw Error('must not be called') },
    savePendingObservation: async () => { throw Error('must not be called') },
  }
  const r = await scrapeAccountWithPending(
    { account: { key: 'discount', provider: 'discount' }, credentials: {}, options: {}, client: null, userId: '11111111-1111-4111-8111-111111111111' },
    deps,
  )
  assert.deepEqual(r.transactions, ['posted'])
  assert.deepEqual(r.accounts, [{ accountNumber: '1', balance: 10 }])
  assert.equal(r.pendingStatus, null)
  assert.equal(seenOptions.pendingTarget, null)
  assert.equal(seenOptions.pendingDiscovery, false)
})

test('stampBalance writes the pair onto the row', () => {
  const t = {}
  stampBalance(t, 123.45, T2)
  assert.equal(t['_account_balance'], 123.45)
  assert.equal(t['_balance_as_of'], T2)
})
