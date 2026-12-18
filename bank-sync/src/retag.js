// Re-attribute the owner (_owner) of transactions in the latest snapshot
// using the CURRENT account registry — without re-scraping the banks. Use it
// after changing an account's owner in `npm run setup` (e.g. switching בנק
// דיסקונט from a person to משותף so salaries split by name), especially when a
// provider is temporarily blocked and a full `resync` isn't possible.
// Also re-runs the keyword catalog over rows still in שונות, so catalog
// updates (git pull) reach already-stored rows.
//
// Only rows whose _source_file IS a current registry label are re-attributed.
// Rows from any other source (legacy labels, retired accounts, manual
// imports) keep their stored _owner — the same preservation a normal sync
// gives them, since mergeSnapshots never overwrites a stored owner.
//
// Read+write only against Supabase; no bank logins. Run: `npm run retag`.
import { pathToFileURL } from 'node:url'
import { config, assertConfig } from './config.js'
import { getJSON, getAccounts, SUPABASE_AUTH_KEY } from './secrets.js'
import { signIn, getLatestSnapshot, getCategoryRules, getUserCategories, insertSnapshot, deleteOtherSnapshots } from './supabaseClient.js'
import { retagOwners } from './owner.js'
import { refreshMiscCategories } from './normalize.js'
import { buildRuleMap } from './categorize.js'

const ils = (n) =>
  `${n < 0 ? '-' : ''}${Math.abs(n).toLocaleString('he-IL', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} ₪`

async function main() {
  assertConfig()
  const auth = await getJSON(SUPABASE_AUTH_KEY)
  if (!auth?.email) throw new Error('No Supabase login stored. Run `npm run setup` first.')
  const accounts = await getAccounts()
  if (!accounts.length) throw new Error('No accounts in the registry. Run `npm run setup` first.')

  console.log('\nAccount owners (from the registry):')
  for (const a of accounts) console.log(`  • ${a.label}  [${a.key}] → ${a.owner || '(unset)'}`)

  const { supabase, userId } = await signIn(config.supabaseUrl, config.supabaseAnonKey, auth.email, auth.password)
  const [txns, rules, customCategories] = await Promise.all([
    getLatestSnapshot(supabase, userId),
    getCategoryRules(supabase, userId),
    getUserCategories(supabase, userId),
  ])
  if (!txns.length) { console.log('\nNo transactions to retag.'); return }
  const ruleMap = buildRuleMap(rules, customCategories)

  const changed = retagOwners(txns, accounts, config.ownerKeywords)

  // Show the per-owner expense/income totals after retagging.
  const totals = {}
  for (const t of txns) {
    const o = t['_owner'] || '(untagged)'
    if (!totals[o]) totals[o] = { count: 0, expense: 0, income: 0 }
    const amt = Number(t['סכום']) || 0
    totals[o].count += 1
    if (amt < 0) totals[o].expense += Math.abs(amt); else totals[o].income += amt
  }
  console.log(`\nRe-tagged ${changed} of ${txns.length} rows. Per-owner now:`)
  for (const [o, e] of Object.entries(totals)) {
    console.log(`  ${o}: ${e.count} txns — expenses ${ils(e.expense)}, income ${ils(e.income)}`)
  }

  const recategorized = refreshMiscCategories(txns, ruleMap)
  console.log(`Re-categorized ${recategorized} שונות row(s) via the current keyword catalog.`)

  if (changed === 0 && recategorized === 0) { console.log('\nNothing changed — snapshot left as-is.'); return }
  console.log('\nWriting updated snapshot…')
  const newId = await insertSnapshot(supabase, userId, txns)
  await deleteOtherSnapshots(supabase, userId, newId)
  console.log('✓ Done. Reload the dashboard with a clean URL (no ?session_id) to see it.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error('retag failed:', e.message); process.exit(1) })
}
