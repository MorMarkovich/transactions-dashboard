// Post-sync sanity checks. Reads the latest Supabase snapshot (what the
// dashboard renders) and flags anything that looks off so you can trust the
// numbers. Read-only. Run: `npm run check`.
//
// Note: the dashboard applies a few more transforms when it loads this data
// (removes the bank's lump-sum credit-card payment, AI-categorizes leftover
// "שונות", applies your category rules). Those don't change counts/totals
// materially for these checks, but it's why a number here can differ slightly
// from the dashboard.
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { config, assertConfig } from './config.js'
import { getJSON, SUPABASE_AUTH_KEY } from './secrets.js'
import { signIn, getLatestSnapshot } from './supabaseClient.js'
import { txnKey, canonicalTxnDate } from './normalize.js'
import { balanceObservations, checkBalanceContinuity } from './balance.js'
import { categorize, categoryFromIssuer, normalizeMerchant } from './categorize.js'
import { SALARY_KEYWORDS, isSalary } from './income.js'

const ils = (n) =>
  `${n < 0 ? '-' : ''}${Math.abs(n).toLocaleString('he-IL', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} ₪`
// Agorot-exact variant for the balance-continuity section, where the whole
// point is a difference that whole-shekel rounding would hide.
const ils2 = (n) =>
  `${n < 0 ? '-' : ''}${Math.abs(n).toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₪`

const SALARY_MIN = process.env.SALARY_MIN !== undefined ? Number(process.env.SALARY_MIN) : 0

let warnings = 0
let problems = 0
const ok = (m) => console.log(`  ✓ ${m}`)
const warn = (m) => { warnings++; console.log(`  ⚠ ${m}`) }
const fail = (m) => { problems++; console.log(`  ✗ ${m}`) }
const section = (t) => console.log(`\n=== ${t} ===`)

function dayOf(ymd) { return Number(String(ymd).slice(8, 10)) }

async function main() {
  assertConfig()
  const auth = await getJSON(SUPABASE_AUTH_KEY)
  if (!auth?.email) throw new Error('No Supabase login stored. Run `npm run setup` first.')
  const { supabase, userId } = await signIn(config.supabaseUrl, config.supabaseAnonKey, auth.email, auth.password)
  const txns = await getLatestSnapshot(supabase, userId)
  const today = new Date().toISOString().slice(0, 10)

  console.log(`\nChecking latest snapshot: ${txns.length} transactions.\n`)
  if (!txns.length) { console.log('No transactions found — nothing to check.'); return }

  // 1. Accounts present + freshness
  section('Accounts & freshness')
  const byAccount = new Map()
  for (const t of txns) {
    const a = t['_source_file'] || '(untagged)'
    if (!byAccount.has(a)) byAccount.set(a, [])
    byAccount.get(a).push(t)
  }
  for (const [acct, list] of byAccount) {
    const latest = list.map((t) => t['תאריך']).filter(Boolean).sort().at(-1)
    const ageDays = latest ? Math.round((Date.parse(today) - Date.parse(latest)) / 86400000) : 999
    const msg = `${acct}: ${list.length} txns, latest ${latest} (${ageDays}d ago)`
    if (ageDays > 12) warn(`${msg} — no recent transactions; sync may have missed the latest, or the account is quiet`)
    else ok(msg)
  }
  if (byAccount.has('(untagged)')) warn('Some transactions have no account tag — run `npm run sync` once more to tag them.')

  // 1b. Per-person split (_owner) — what the dashboard's מור/שלי filter uses.
  section('Owners (per-person split)')
  const byOwner = new Map()
  for (const t of txns) {
    const o = (t['_owner'] || '(untagged)').toString()
    if (!byOwner.has(o)) byOwner.set(o, { count: 0, expense: 0, income: 0 })
    const e = byOwner.get(o)
    e.count += 1
    const amt = Number(t['סכום']) || 0
    if (amt < 0) e.expense += Math.abs(amt)
    else e.income += amt
  }
  for (const [o, e] of [...byOwner.entries()].sort((a, b) => b[1].count - a[1].count)) {
    ok(`${o}: ${e.count} txns — expenses ${ils(e.expense)}, income ${ils(e.income)}`)
  }
  if (byOwner.has('(untagged)')) warn('Some rows have no _owner tag — they won\'t appear under מור/שלי.')

  // 1c. Balance continuity — the bank-reported balance (יתרת עו"ש) stamped on
  // the bank rows at scrape time (balance.js) is a reconciliation anchor:
  // previous balance + the account's own signed transactions between the two
  // observation dates must equal the latest reported balance.
  section('Balance continuity (יתרת עו"ש)')
  const observations = balanceObservations(txns)
  if (!observations.size) {
    ok('No bank balance recorded yet — balances are captured from the next sync.')
  }
  for (const [source, obs] of observations) {
    const r = checkBalanceContinuity(txns, source, obs)
    if (r.status === 'single') {
      ok(`${source}: balance ${ils2(r.curr.balance)} as of ${canonicalTxnDate(r.curr.asOf)} — first observation; continuity is verified from the next sync.`)
    } else if (r.status === 'ok') {
      ok(`${source}: ${ils2(r.prev.balance)} + ${ils2(r.sum)} (${r.count} txns, ${canonicalTxnDate(r.prev.asOf)} → ${canonicalTxnDate(r.curr.asOf)}) = ${ils2(r.curr.balance)}`)
    } else {
      warn(`${source}: balance continuity off by ${ils2(r.diff)} — ${ils2(r.prev.balance)} + ${ils2(r.sum)} (${r.count} txns) = ${ils2(r.expected)}, but the bank reported ${ils2(r.curr.balance)} on ${canonicalTxnDate(r.curr.asOf)}.`)
    }
  }

  // 2. Exact duplicates (should be none after dedup)
  section('Duplicates')
  const seen = new Map()
  let dupes = 0
  for (const t of txns) { const k = txnKey(t); seen.set(k, (seen.get(k) || 0) + 1) }
  for (const [k, c] of seen) if (c > 1) { dupes++; if (dupes <= 5) fail(`duplicate (${c}×): ${k}`) }
  if (dupes === 0) ok('No exact duplicates (date + amount + description).')
  else fail(`${dupes} duplicate key(s) found.`)

  // 3. Possible cross-account double counts (same |amount| same day, different account)
  section('Possible double counts (review)')
  const byAmtDay = new Map()
  for (const t of txns) {
    const key = `${canonicalTxnDate(t['תאריך'])}|${Math.abs(Number(t['סכום']) || 0)}`
    if (!byAmtDay.has(key)) byAmtDay.set(key, [])
    byAmtDay.get(key).push(t)
  }
  let flagged = 0
  for (const [, list] of byAmtDay) {
    const accts = new Set(list.map((t) => t['_source_file']))
    if (list.length > 1 && accts.size > 1 && Math.abs(Number(list[0]['סכום'])) >= 100) {
      flagged++
      if (flagged <= 6) warn(`${list[0]['תאריך']} ${ils(Number(list[0]['סכום']))} appears in ${[...accts].join(' + ')} — same amount/day across accounts`)
    }
  }
  if (flagged === 0) ok('No same-amount/same-day matches across different accounts.')
  else warn(`${flagged} case(s) above — usually fine, but worth a glance for double counting.`)

  // 4. Sign sanity
  section('Sign sanity')
  const wrongSign = txns.filter((t) => Number(t['סכום']) < 0 && SALARY_KEYWORDS.some((k) => String(t['תיאור'] || '').toLowerCase().includes(k)))
  if (wrongSign.length === 0) ok('No salary-like rows with a negative (expense) sign.')
  else wrongSign.slice(0, 5).forEach((t) => fail(`salary-like but negative: ${t['תאריך']} ${ils(Number(t['סכום']))} ${t['תיאור']}`))

  // 5. Income / salary per month — the timing issue you flagged
  section('Income per month (salaries)')
  const salaries = txns.filter((t) => isSalary(t, SALARY_MIN))
  const months = [...new Set(txns.map((t) => t['חודש']).filter(Boolean))].sort((a, b) => {
    const [ma, ya] = a.split('/'); const [mb, yb] = b.split('/'); return (ya - yb) || (ma - mb)
  })
  const salByMonth = new Map()
  for (const t of salaries) {
    const m = t['חודש'] || '—'
    if (!salByMonth.has(m)) salByMonth.set(m, [])
    salByMonth.get(m).push(t)
  }
  for (const m of months) {
    const list = salByMonth.get(m) || []
    const lines = list.map((t) => `${t['תאריך']} ${ils(Number(t['סכום']))} (${t['תיאור']})`).join(' | ')
    if (list.length === 0) warn(`${m}: no salary detected`)
    else if (list.length === 2) ok(`${m}: ${list.length} salaries — ${lines}`)
    else warn(`${m}: ${list.length} salaries (expected 2) — ${lines}`)
    // Boundary salaries — may belong to an adjacent month (skip ones already
    // re-attributed by the income-month shift).
    for (const t of list) {
      if (t['_income_shifted']) continue
      const d = dayOf(t['תאריך'])
      if (d >= 25) warn(`   ↳ ${t['תאריך']} salary lands late in the month — may belong to the NEXT month`)
      else if (d <= 3) warn(`   ↳ ${t['תאריך']} salary lands at month start — may belong to the PREVIOUS month`)
    }
  }

  // 5b. Uncategorized (שונות) — surface the merchants that still fall through
  // the keyword catalog so they can be added precisely. "שונות" should be rare.
  //
  // The headline number counts only real EXPENSES. Income (salaries, refunds,
  // transfers in) and the bank's lump-sum credit-card bill payments are also
  // left as שונות but aren't consumer spending — the dashboard shows income
  // separately and strips the card-bill payments — so we report them apart
  // instead of inflating the "missing from catalog" figure.
  section('Uncategorized (שונות)')
  // Same keywords the dashboard uses to strip lump-sum card-bill payments.
  const CARD_BILL = ['ישראכרט', 'isracard', 'ויזה', 'visa', 'כאל', 'כ.א.ל', 'cal',
    'לאומי קארד', 'מסטרקארד', 'mastercard', 'דיינרס', 'diners', 'אמקס', 'amex',
    'מקס איט', 'max it', 'מקס ']
  // A card-bill payment is the lump sum that LEAVES the bank account to pay a
  // card company — so it only counts on a BANK-statement row (_is_bank_row),
  // exactly like the dashboard. A "מקס איט פי" charge that sits on the MAX card
  // itself is a real purchase (made via the wallet), NOT a bill payment.
  const isCardBill = (t) => Boolean(t['_is_bank_row']) && Number(t['סכום']) < 0 &&
    CARD_BILL.some((k) => String(t['תיאור'] || '').toLowerCase().includes(k.toLowerCase()))

  const allMisc = txns.filter((t) => (t['קטגוריה'] || 'שונות') === 'שונות')
  const income = allMisc.filter((t) => Number(t['סכום']) > 0)
  const cardBills = allMisc.filter((t) => isCardBill(t))
  const misc = allMisc.filter((t) => Number(t['סכום']) < 0 && !isCardBill(t)) // real expenses

  const expenseCount = txns.filter((t) => Number(t['סכום']) < 0).length || 1
  if (misc.length === 0) {
    ok('No real expenses left in שונות — every expense is categorized.')
  } else {
    const pct = Math.round((misc.length / expenseCount) * 100)
    const totalMisc = misc.reduce((s, t) => s + Math.abs(Number(t['סכום']) || 0), 0)
    const msg = `${misc.length} EXPENSE transaction(s) in שונות (${pct}% of expenses, ${ils(totalMisc)})`
    if (pct >= 15) fail(`${msg} — still high; paste the list below to extend the catalog.`)
    else if (pct >= 5) warn(`${msg} — review the top merchants below.`)
    else ok(msg)
    // Group by merchant (strip the installment suffix so "X (תשלום 1/3)" groups with "X").
    const byMerchant = new Map()
    for (const t of misc) {
      const name = String(t['תיאור'] || 'לא ידוע').replace(/\s*\(תשלום \d+\/\d+\)\s*$/, '').trim()
      const e = byMerchant.get(name) || { count: 0, total: 0 }
      e.count += 1
      e.total += Math.abs(Number(t['סכום']) || 0)
      byMerchant.set(name, e)
    }
    const top = [...byMerchant.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 20)
    console.log(`\n  Top uncategorized EXPENSES (paste these to get rules added):`)
    for (const [name, e] of top) console.log(`    • ${name} — ${e.count}× , ${ils(e.total)}`)
  }
  // These are uncategorized too, but handled elsewhere — not a catalog gap.
  if (income.length) ok(`(${income.length} income row(s) in שונות — shown in income views, not expenses.)`)
  if (cardBills.length) ok(`(${cardBills.length} card-bill payment(s) in שונות — stripped by the dashboard to avoid double counting.)`)

  // 5c. Pipeline accuracy vs the golden labeled set (if the user keeps one).
  // golden.json (gitignored) maps merchant → the CORRECT category, curated by
  // the user via `npm run golden`. We re-run the automatic pipeline (keyword
  // catalog + issuer fallback — no user rules, we're measuring the automation)
  // over each labeled merchant and report the hit rate, so catalog changes are
  // regression-tested against real data instead of gut feeling.
  section('Categorization accuracy (golden set)')
  const goldenPath = path.resolve(process.cwd(), 'golden.json')
  if (!existsSync(goldenPath)) {
    ok('No golden.json — run `npm run golden` to create a labeled set and measure accuracy here.')
  } else {
    let golden = null
    try {
      golden = JSON.parse(readFileSync(goldenPath, 'utf8'))
      if (!Array.isArray(golden)) throw new Error('expected a JSON array')
    } catch (e) {
      fail(`golden.json is not readable: ${e.message}`)
    }
    if (Array.isArray(golden) && golden.length) {
      // Snapshot row per merchant, preferring one that carries the issuer
      // sector (ענף_מקור) so the fallback is measured too.
      const rowByKey = new Map()
      for (const t of txns) {
        const key = normalizeMerchant(t['תיאור'])
        const cur = rowByKey.get(key)
        if (!cur || (!cur['ענף_מקור'] && t['ענף_מקור'])) rowByKey.set(key, t)
      }
      let right = 0
      const misses = []
      for (const g of golden) {
        if (!g?.merchant || !g?.category) continue
        const row = rowByKey.get(normalizeMerchant(g.merchant))
        let predicted = categorize(g.merchant)
        if (predicted === 'שונות') predicted = categoryFromIssuer(row?.['ענף_מקור']) || predicted
        if (predicted === g.category) right++
        else misses.push({ merchant: g.merchant, expected: g.category, got: predicted })
      }
      const total = right + misses.length
      const pct = total ? Math.round((right / total) * 100) : 0
      const msg = `pipeline accuracy: ${right}/${total} (${pct}%) on your labeled merchants`
      if (pct >= 90) ok(msg)
      else if (pct >= 75) warn(`${msg} — see the mismatches below.`)
      else fail(`${msg} — the catalog needs work; see below.`)
      for (const m of misses.slice(0, 15)) {
        console.log(`    • ${m.merchant}: expected ${m.expected}, pipeline says ${m.got}`)
      }
      if (misses.length > 15) console.log(`    … and ${misses.length - 15} more mismatch(es)`)
    } else if (golden) {
      ok('golden.json is empty — run `npm run golden` to seed it.')
    }
  }

  // 6. Outliers + future dates
  section('Outliers & dates')
  const OUTLIER = Number(process.env.OUTLIER_MIN) || 15000
  const big = txns.filter((t) => Math.abs(Number(t['סכום']) || 0) >= OUTLIER)
  if (big.length) big.slice(0, 10).forEach((t) => warn(`large (${ils(Number(t['סכום']))}): ${t['תאריך']} ${t['תיאור']} [${t['_source_file']}]`))
  else ok(`No transactions over ${ils(OUTLIER)}.`)
  const future = txns.filter((t) => t['תאריך'] > today)
  if (future.length) fail(`${future.length} transaction(s) dated in the future.`)
  else ok('No future-dated transactions.')

  // Summary
  section('Summary')
  console.log(`  ${problems} problem(s), ${warnings} warning(s).`)
  if (problems === 0 && warnings === 0) console.log('  Everything looks consistent. ✅')
  else console.log('  Review the ⚠/✗ lines above.')
}

main().catch((e) => { console.error('check failed:', e.message); process.exit(1) })
