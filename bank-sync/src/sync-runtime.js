// Orchestrates one sync run: scrape each configured provider locally, normalize
// + categorize, merge into the latest Supabase snapshot (dedup), and insert the
// merged snapshot. Exposed as a function (used by server.js) and runnable
// directly as a CLI (`npm run sync`).
import {withLocalSyncLock} from './local-sync-lock.js'
import { safeErrorCode, safeError } from './safe-errors.js'
import { config, assertConfig } from './config.js'
import { getJSON, credKey, getAccounts, SUPABASE_AUTH_KEY } from './secrets.js'
import { PROVIDER_LABELS, isRetiredAccount, isBankProvider } from './providers.js'
import { resolveAccountBalance, stampBalance } from './balance.js'
import { scrapeAccountWithPending } from './pending-runtime.js'
import { normalizeTxn, mergeSnapshots } from './normalize.js'
import { buildRuleMap } from './categorize.js'
import { applyIncomeMonthShift } from './income.js'
import { signIn, getLatestSnapshot, getCategoryRules, getUserCategories, insertSnapshot, deleteOtherSnapshots } from './supabaseClient.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The accounts to sync: the keychain registry if present, otherwise a legacy
// fallback derived from PROVIDERS (one account per provider, owner unknown).
// ACCOUNTS (env) narrows the run to specific account keys — e.g. pull only one
// Isracard card without re-logging into the other (avoids rate-limit blocks).
async function resolveAccounts() {
  const registry = await getAccounts()
  const all = registry.length ? registry : config.providers.map((provider) => ({
    key: provider,
    provider,
    owner: undefined,
    label: PROVIDER_LABELS[provider] || provider,
  }))
  if (config.accounts.length) return all.filter((a) => config.accounts.includes(a.key))
  return all
}

/**
 * @param {(msg:string)=>void} [log] log callback
 * @param {{fresh?: boolean, onProgress?: (event: object) => void}} [opts]
 */
export async function runSync(...args){return withLocalSyncLock(()=>runSyncUnlocked(...args))}
async function runSyncUnlocked(log = () => {}, { fresh = false, onProgress = () => {} } = {}) {
  assertConfig()

  const auth = await getJSON(SUPABASE_AUTH_KEY)
  if (!auth?.email || !auth?.password) {
    throw safeError('SYNC_SETUP_REQUIRED')
  }

  log(fresh ? 'מתחבר ל-Supabase (רענון מלא)…' : 'מתחבר ל-Supabase…')
  const { supabase, userId } = await signIn(config.supabaseUrl, config.supabaseAnonKey, auth.email, auth.password)

  // Always read the existing snapshot. A normal sync merges into it; a fresh
  // resync uses it to PRESERVE rows from accounts that fail to scrape this run
  // (so a temporary block — e.g. Isracard anti-bot — can't wipe good data).
  onProgress({ stage: 'loading', percent: 10 })
  const [existing, rules, customCategories] = await Promise.all([
    getLatestSnapshot(supabase, userId),
    getCategoryRules(supabase, userId),
    getUserCategories(supabase, userId),
  ])
  const ruleMap = buildRuleMap(rules, customCategories)

  const freshTxns = []
  const byProvider = {}
  const errors = {}
  const pendingStatuses = {}

  const allAccounts = await resolveAccounts()
  // Retired sources (e.g. the closed MAX card) are never scraped and never
  // reported as failed; their historical rows are kept even on a fresh resync.
  const retired = allAccounts.filter(isRetiredAccount)
  const accounts = allAccounts.filter((a) => !isRetiredAccount(a))
  if (retired.length) log(`מקורות לא פעילים (לא נסרקים, ההיסטוריה נשמרת): ${retired.map((a) => a.label || a.key).join(', ')}`)
  let prevProvider = null
  for (const [index, acct] of accounts.entries()) {
    const accountProgress = { account: index + 1, accounts: accounts.length }
    const percent = 15 + Math.floor(70 * index / accounts.length)
    onProgress({ stage: 'collecting', percent, ...accountProgress })
    const credentials = await getJSON(credKey(acct.key))
    if (!credentials) {
      log(`דילוג על ${acct.label || acct.key} (אין פרטי התחברות)`) // not set up — skip
      continue
    }
    // Pause between accounts so logins don't fire back-to-back (helps avoid
    // anti-bot blocks, e.g. Isracard's "Block Automation"). Wait longer when
    // hitting the SAME provider twice in a row (e.g. two Isracard cards).
    if (prevProvider !== null) {
      const ms = prevProvider === acct.provider ? config.sameProviderDelayMs : config.accountDelayMs
      if (ms > 0) {
        onProgress({ stage: 'waiting', percent, ...accountProgress })
        log(`ממתין ${Math.round(ms / 1000)} שניות לפני החשבון הבא…`)
        await sleep(ms)
        onProgress({ stage: 'collecting', percent, ...accountProgress })
      }
    }
    prevProvider = acct.provider
    try {
      log(`סורק ${acct.label || acct.key}…`)
      const collected = await scrapeAccountWithPending({account:acct,credentials,client:supabase,userId,options:{
        monthsBack: config.monthsBack,
        // Discount's login blocks headless browsers (serve sync fails with
        // BANK_SCRAPE_FAILED; a visible browser succeeds — verified
        // 2026-12-29), so Discount is always scraped with a visible browser.
        // Other providers follow the global SHOW_BROWSER setting.
        showBrowser: config.showBrowser || acct.provider === 'discount',
        executablePath: config.chromePath,
        keepBrowserOpen: config.keepBrowserOpen,
        timeout: config.scrapeTimeout,
        navigationRetryCount: config.navRetryCount,
        combineInstallments: config.combineInstallments,
        additionalTransactionInformation: config.isracardExtraInfo,
        onStage: stage => log(`שלב איסוף: ${stage}`),
      }})
      const raw=collected.transactions
      if(collected.pendingStatus) pendingStatuses[acct.key]=collected.pendingStatus
      if(collected.pendingStatus) log(`אישורים זמניים: ${collected.pendingStatus}`)
      // Bank scrapers also report the account's current balance (יתרת עו"ש);
      // stamp it onto this run's rows so the snapshot carries it (balance.js)
      // and `npm run check` can verify continuity between observations.
      // Card accounts report no balance and are never stamped.
      const balanceAsOf = new Date().toISOString()
      const bankAccount = isBankProvider(acct.provider)
      let stampedBalance = null
      let count = 0
      for (const t of raw) {
        const n = normalizeTxn(t, acct, ruleMap, config.ownerKeywords)
        if (n) {
          if (bankAccount) {
            const bal = resolveAccountBalance(collected.accounts, t)
            if (bal !== null) { stampBalance(n, bal, balanceAsOf); stampedBalance = bal }
          }
          freshTxns.push(n); count++
        }
      }
      byProvider[acct.key] = count
      log(`${acct.label || acct.key}: ${count} עסקאות`)
      if (stampedBalance !== null) log(`יתרת עו"ש ${acct.label || acct.key}: ${stampedBalance} ₪ (נכון ל-${balanceAsOf.slice(0, 10)})`)
    } catch (err) {
      if (safeErrorCode(err) === 'BANK_CLEANUP_REQUIRED') throw err
      errors[acct.key] = safeErrorCode(err, 'BANK_SCRAPE_FAILED')
      log(`שגיאה ב-${acct.label || acct.key}: ${errors[acct.key]}`)
    }
  }

  // On a fresh resync, start from the existing rows of accounts that FAILED
  // this run (so they're kept), then layer the fresh data over them. Accounts
  // that succeeded get fully replaced by their fresh scrape. A normal sync just
  // merges into everything that already exists.
  onProgress({ stage: 'merging', percent: 85 })
  let baseRows = existing
  if (fresh) {
    const failedLabels = new Set(
      accounts
        .filter((a) => errors[a.key])
        .map((a) => a.label || PROVIDER_LABELS[a.provider] || a.provider),
    )
    for (const a of retired) failedLabels.add(a.label || PROVIDER_LABELS[a.provider] || a.provider)
    baseRows = (existing || []).filter((t) => failedLabels.has(t['_source_file']))
    if (baseRows.length) {
      log(`שומר ${baseRows.length} עסקאות קיימות מחשבונות שנכשלו (${[...failedLabels].join(', ')}) כדי לא למחוק אותן`)
    }
  }
  const { merged, added, enriched, removed } = mergeSnapshots(baseRows, freshTxns)
  if (removed) log(`הוסרו ${removed} עסקאות כפולות מה-snapshot הקיים`)

  // Re-attribute boundary salaries to a consistent month (applies to existing
  // rows too, so historical months get corrected).
  const shifted = applyIncomeMonthShift(merged, {
    direction: config.incomeShiftDirection,
    cutoffDay: config.incomeShiftDay,
    salaryMin: config.salaryMin,
  })
  if (shifted) log(`התאמת חודש להכנסות: ${shifted} משכורות שויכו לחודש הנכון`)

  onProgress({ stage: 'saving', percent: 94 })
  if (fresh) {
    // Replace everything: write the fresh snapshot, then delete the old ones.
    if (merged.length === 0) {
      log('לא נאספו עסקאות — לא בוצע רענון (כדי לא למחוק נתונים קיימים).')
    } else {
      log(`כותב snapshot חדש (${merged.length} עסקאות) ומוחק את הישנים…`)
      const newId = await insertSnapshot(supabase, userId, merged)
      await deleteOtherSnapshots(supabase, userId, newId)
    }
  } else if (added > 0 || enriched > 0 || shifted > 0 || removed > 0) {
    log(`שומר snapshot (${merged.length} עסקאות, ${added} חדשות${enriched ? `, ${enriched} עודכנו` : ''})…`)
    const newId = await insertSnapshot(supabase, userId, merged)
    // Keep a small recovery window without letting routine syncs grow the
    // snapshot table forever.
    await deleteOtherSnapshots(supabase, userId, newId, 5)
  } else {
    log('אין שינויים — לא נשמר snapshot חדש.')
  }

  return { success: true, fresh, added, enriched, removed, shifted, total: merged.length, byProvider, errors, pendingStatuses }
}
