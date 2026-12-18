// Bank-account balance (יתרת עו"ש) capture + continuity verification.
//
// Storage decision: the snapshot (`saved_transactions.data`) is strictly a
// JSONB array of transaction rows, read as an array by bank-sync, the
// dashboard frontend and the backend /restore-session — there is no payload
// object to hang metadata on, and a synthetic meta-row would corrupt the
// transaction counts the dashboard and `npm run check` reconcile to the row.
// So the balance rides as two metadata fields on the bank account's OWN
// transaction rows (the established `_`-prefixed convention: _provider,
// _source_file, _is_bank_row, …):
//
//   _account_balance  the balance the bank reported at scrape time
//   _balance_as_of    ISO timestamp of that scrape
//
// Every row of a bank account scraped in a run is stamped with that run's
// balance. mergeSnapshots treats the pair as newest-wins for same-source
// matches, but a displaced observation is demoted to the row's previous pair
// (_previous_account_balance + _previous_balance_as_of) instead of being
// lost: a re-scrape inside the same scrape window would otherwise overwrite
// the only copy of the previous observation on every overlapping row, and
// continuity could never be verified until the window slid. The distinct
// (as_of → balance) pairs across the account's rows — current and previous
// pairs alike — ARE the balance history, no extra table needed. Snapshots
// written before this feature simply have no stamps: balance absent,
// continuity check skips.
import { canonicalTxnDate } from './normalize.js'

export const BALANCE_TOLERANCE = 0.05

const finite = (v) => typeof v === 'number' && Number.isFinite(v)

/**
 * Pick the balance that belongs to one raw scraper transaction out of the
 * adapter's per-account list ([{ accountNumber, balance }]). Matches by the
 * transaction's own accountNumber when present; a single balance-bearing
 * account needs no match; multiple unmatched accounts are ambiguous → null
 * (never guess a balance onto the wrong account).
 */
export function resolveAccountBalance(accounts, rawTxn) {
  const entries = (accounts || []).filter((a) => a && finite(a.balance))
  if (!entries.length) return null
  const num = rawTxn?.accountNumber
  if (num !== undefined && num !== null && String(num) !== '') {
    const match = entries.find((a) => a.accountNumber !== null && a.accountNumber !== undefined
      && String(a.accountNumber) === String(num))
    return match ? match.balance : null
  }
  return entries.length === 1 ? entries[0].balance : null
}

/** Stamp one normalized row with a balance observation. */
export function stampBalance(txn, balance, asOf) {
  txn['_account_balance'] = balance
  txn['_balance_as_of'] = asOf
  return txn
}

/**
 * Distinct balance observations per bank source file, oldest → newest:
 * Map<sourceFile, [{ asOf, balance }]>. Only bank rows (_is_bank_row) with a
 * well-formed stamp count. Rows are the history: each sync stamps its own
 * rows, older rows keep older stamps.
 */
export function balanceObservations(txns) {
  const bySource = new Map()
  for (const t of txns || []) {
    if (!t || t['_is_bank_row'] !== true) continue
    const source = t['_source_file'] || '(untagged)'
    // The previous pair is the observation the current pair displaced on
    // this row (see mergeSnapshots); it is the same account's history, so it
    // counts as an observation of this source. It is read first so the
    // current pair wins if the two ever share an as-of timestamp.
    const pairs = [
      [t['_previous_account_balance'], t['_previous_balance_as_of']],
      [t['_account_balance'], t['_balance_as_of']],
    ]
    for (const [balance, asOf] of pairs) {
      if (!finite(balance) || typeof asOf !== 'string' || !asOf) continue
      if (!bySource.has(source)) bySource.set(source, new Map())
      bySource.get(source).set(asOf, balance)
    }
  }
  const out = new Map()
  for (const [source, byAsOf] of bySource) {
    out.set(source, [...byAsOf.entries()]
      .map(([asOf, balance]) => ({ asOf, balance }))
      .sort((a, b) => (a.asOf < b.asOf ? -1 : a.asOf > b.asOf ? 1 : 0)))
  }
  return out
}

/** The newest observation per bank source file: Map<sourceFile, {asOf, balance}>. */
export function latestBalances(txns) {
  const out = new Map()
  for (const [source, obs] of balanceObservations(txns)) {
    if (obs.length) out.set(source, obs[obs.length - 1])
  }
  return out
}

const round2 = (n) => Math.round(n * 100) / 100

/**
 * Continuity check between the two newest observations of one bank source:
 * prevBalance + Σ(signed amounts of that source's rows dated in
 * (prevDate, currDate]) should equal currBalance. Transaction dates are
 * date-only, so the window is by calendar date: rows dated ON the previous
 * observation's date were already inside that balance; rows dated on the
 * current observation's date are inside the current one.
 *
 * Returns { status: 'none' | 'single' } when there aren't two observations,
 * otherwise { status: 'ok' | 'mismatch', prev, curr, sum, count, expected, diff }.
 */
export function checkBalanceContinuity(txns, source, observations) {
  const obs = observations || []
  if (!obs.length) return { status: 'none' }
  if (obs.length === 1) return { status: 'single', curr: obs[0] }
  const prev = obs[obs.length - 2]
  const curr = obs[obs.length - 1]
  const from = canonicalTxnDate(prev.asOf)
  const to = canonicalTxnDate(curr.asOf)
  let sum = 0
  let count = 0
  for (const t of txns || []) {
    if (!t || (t['_source_file'] || '(untagged)') !== source) continue
    const d = canonicalTxnDate(t['תאריך'])
    if (!d || d <= from || d > to) continue
    const amt = Number(t['סכום'])
    if (!Number.isFinite(amt)) continue
    sum += amt
    count++
  }
  sum = round2(sum)
  const expected = round2(prev.balance + sum)
  const diff = round2(expected - curr.balance)
  return {
    status: Math.abs(diff) <= BALANCE_TOLERANCE ? 'ok' : 'mismatch',
    prev, curr, sum, count, expected, diff,
  }
}
