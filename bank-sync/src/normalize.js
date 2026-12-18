// Turn raw israeli-bank-scrapers transactions into the dashboard's Hebrew-keyed
// shape (see backend/app/models/transaction.py + data_processor.py).
import { categorize, applyRules, subcategorize, categoryFromIssuer, isForeignExempt, VALID_CATEGORIES, migrateCategory, ruleSubcategory, normalizeMerchant } from './categorize.js'
import { isBankProvider, PROVIDER_LABELS } from './providers.js'
import { detectOwner } from './owner.js'

// Keep the same Bit descriptors as the backend statement classifier.
function isBitDescription(description) {
  const merchant = normalizeMerchant(description)
  return /^(?:bit(?:pay)?|ביט)(?=$|[\s*:/–-])/.test(merchant)
    || /(?<![\p{L}\p{N}_])(?:העברה|העברת כספים|תשלום|שליחה|קבלת כספים) (?:בביט|ביט|ב[ -]?bit|bit)(?![\p{L}\p{N}_])/u.test(merchant)
}

function pad2(n) { return String(n).padStart(2, '0') }
function ymd(d) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` }
function mmYYYY(d) { return `${pad2(d.getMonth() + 1)}/${d.getFullYear()}` }

// pandas dayofweek: Monday=0 … Sunday=6. JS getDay(): Sunday=0 … Saturday=6.
function pandasDow(d) { return (d.getDay() + 6) % 7 }

/**
 * @param {object} raw   one scraper txn ({ date, processedDate, chargedAmount, originalAmount, description, memo })
 * @param {string|{provider:string,owner?:string,label?:string}} account  account (or a bare provider id)
 * @param {Map<string,string>} ruleMap merchant→category overrides
 * @param {object} [ownerKeywords]  owner → keywords map for joint-account attribution
 * @returns normalized txn, or null if it should be dropped (zero amount / bad date)
 */
export function normalizeTxn(raw, account, ruleMap, ownerKeywords) {
  // Accept a bare provider string for backward compatibility.
  const acct = typeof account === 'string'
    ? { provider: account, owner: undefined, label: PROVIDER_LABELS[account] || account }
    : account
  const provider = acct.provider
  const date = new Date(raw.date)
  if (isNaN(date.getTime())) return null

  // chargedAmount is already signed (expenses negative, credits positive) for
  // both bank accounts and credit cards; fall back to originalAmount.
  const amount = Number(raw.chargedAmount ?? raw.originalAmount ?? 0)
  if (!Number.isFinite(amount) || amount === 0) return null

  const baseDesc = (String(raw.description ?? '').trim()) || 'לא ידוע'
  const bankRow = isBankProvider(provider)
  const bankMemo = String(raw.memo ?? '').trim()

  // The card company's own sector for the merchant (MAX sends it with every
  // transaction; Isracard needs the opt-in extra-info fetch). Stored so the
  // dashboard/retag can use it later, and used below as a weak fallback.
  const issuerCategory = raw.category ? String(raw.category).trim() : ''

  // Categorize on the clean merchant name (before any installment suffix).
  // Precedence: catalog > user rules > issuer sector, so a rule can decide a
  // catalog-unknown merchant but never fight the catalog, and the issuer
  // only fills what both left uncategorized. Mirrors the backend restore.
  let category = applyRules(categorize(baseDesc), baseDesc, ruleMap)
  if (category === 'שונות') {
    category = categoryFromIssuer(issuerCategory) || category
  }
  // Subcategory (קטגוריה_משנה) derived from the finalized category. The
  // dashboard re-derives this on restore too, so this is parity-only.
  const subcategory = ruleSubcategory(category, baseDesc, ruleMap)

  // When installments are split, each monthly charge shares the merchant, date
  // and amount — tag it with n/total so it stays a distinct row (survives dedup)
  // and reads clearly on the statement.
  let description = baseDesc
  const inst = raw.installments
  if (inst && Number(inst.total) > 1) {
    description = `${baseDesc} (תשלום ${inst.number}/${inst.total})`
  }

  const txn = {
    'תאריך': ymd(date),
    'תיאור': description,
    'קטגוריה': category,
    'קטגוריה_משנה': subcategory,
    'סכום': amount,
    'סכום_מוחלט': Math.abs(amount),
    'חודש': mmYYYY(date),
    'יום_בשבוע': pandasDow(date),
    'הערות': bankMemo || null,
    '_is_bank_row': bankRow,
    // Tag the account so you can filter/reconcile per card in the dashboard
    // (the existing "source" UI reads _source_file) and in `npm run verify`.
    '_source_file': acct.label || PROVIDER_LABELS[provider] || provider,
    '_provider': provider,
    // Issuer's own sector name (may be '') — kept so retag/restore can use it.
    'ענף_מקור': issuerCategory || null,
    // Owner attribution: personal account → its owner; joint → name-detected.
    '_owner': detectOwner(baseDesc, acct.owner, ownerKeywords),
  }

  // Keep the provider's text apart from notes edited in the dashboard.
  if (isBitDescription(baseDesc)) {
    txn._bank_memo = bankMemo
  }

  // Card suffix — card accounts only. The scraper reports the card number
  // per ACCOUNT (Isracard's cardNumber) and scrape.js tags each raw txn
  // with it. Only the last four digits are stored: they are the display
  // label the dashboard's statement view groups by (last_four), and the
  // full number never belongs in the snapshot.
  if (!bankRow && raw.accountNumber != null) {
    const digits = String(raw.accountNumber).replace(/\D/g, '')
    if (digits.length >= 4) txn['ארבע ספרות אחרונות'] = digits.slice(-4)
  }

  // Billing date — credit cards only.
  if (!bankRow && raw.processedDate) {
    const pd = new Date(raw.processedDate)
    if (!isNaN(pd.getTime())) {
      txn['תאריך_חיוב'] = ymd(pd)
      txn['חודש_חיוב'] = mmYYYY(pd)
    }
  }

  return txn
}

// Legacy/uploaded rows may carry a full timestamp ("2026-08-06T00:00:00")
// while freshly scraped rows carry a plain date ("2026-08-06"). Both are the
// same calendar day, so dedup must compare the date part only — comparing the
// raw strings let the same salary land twice (Aug–Nov 2026).
export function canonicalTxnDate(value) {
  const s = String(value ?? '')
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s
}

// Dedup key — matches the backend's dedup columns [תאריך, סכום, תיאור],
// with the date canonicalized as above.
export function txnKey(t) {
  return `${canonicalTxnDate(t['תאריך'])}|${t['סכום']}|${t['תיאור']}`
}

// Two rows with the same txnKey are the same transaction only when their
// source tags agree (or one side is untagged, as legacy rows can be).
// Identical-looking rows on different accounts are distinct purchases and
// must survive — same boundary the backend restore dedup keeps.
// Same identity fields the backend restore dedup keeps
// (backend/app/services/source_identity.py), plus the billing cycle.
const SOURCE_FIELDS = ['_provider', '_source_file', '_owner', '_is_bank_row',
  '_card_source_id', 'ארבע ספרות אחרונות', '_source_transaction_id']
const isMissing = (v) => v === undefined || v === null || v === ''
// An income-shifted card credit's stored billing date is synthetic —
// applyIncomeMonthShift rewrote it to the 1st of the attributed month —
// while a fresh scrape of the same transaction carries its real billing
// date. Comparing the two cycles literally makes the re-scrape look like a
// new row and duplicates it (this bites exactly the rows SALARY_MIN opts
// into shifting: positive card credits with no salary keyword). The
// synthetic date carries no identity, so it must not veto the match.
function hasSyntheticShiftCycle(t) {
  return t['_income_shifted'] === true && t['_is_bank_row'] !== true
    && Number(t['סכום']) > 0
}
function sameSource(a, b) {
  if (!SOURCE_FIELDS.every((f) => isMissing(a[f]) || isMissing(b[f]) || a[f] === b[f])) return false
  const cycleA = a['תאריך_חיוב']
  const cycleB = b['תאריך_חיוב']
  return isMissing(cycleA) || isMissing(cycleB)
    || canonicalTxnDate(cycleA) === canonicalTxnDate(cycleB)
    || hasSyntheticShiftCycle(a) || hasSyntheticShiftCycle(b)
}

// "ישראכרט (joint)" is a legacy label: the configured accounts are the two
// personal Isracard cards, and current setup never produces this label (a
// joint account is labelled with the bare provider name). A stored joint row
// whose exact txnKey also exists on a personal Isracard card is therefore a
// second copy of that card's transaction, not a distinct purchase. Joint rows
// with no personal counterpart are kept — they may be the only copy.
const LEGACY_JOINT_ISRACARD = 'ישראכרט (joint)'
function isLegacyJointIsracard(t) {
  return t['_source_file'] === LEGACY_JOINT_ISRACARD
}
function isPersonalIsracard(t) {
  return !isLegacyJointIsracard(t)
    && (t['_provider'] === 'isracard' || String(t['_source_file'] || '').startsWith('ישראכרט'))
}

// Balance observations (_account_balance + _balance_as_of, see balance.js)
// travel as a pair and are NOT fill-if-missing: a re-scrape of the same
// transaction carries a NEWER observation of the account balance, and the
// stored row must move to it — otherwise a sync that adds no new rows could
// never update the balance. Newest as_of wins; an older stamp never
// downgrades a newer one. Callers only backfill between same-source rows
// (or pass the pair in `exclude` for cross-source backfills).
//
// The observation the winner displaces is not discarded: it is demoted to
// the row's previous pair (_previous_account_balance/_previous_balance_as_of).
// Without that, a second sync inside the same scrape window overwrites the
// previous observation on every overlapping row and check.js's continuity
// test never sees two observations until the window slides months later.
const BALANCE_FIELDS = ['_account_balance', '_balance_as_of',
  '_previous_account_balance', '_previous_balance_as_of']
const balancePair = (row, balanceField, asOfField) => {
  const balance = row[balanceField]
  const asOf = row[asOfField]
  return typeof balance === 'number' && Number.isFinite(balance)
    && typeof asOf === 'string' && asOf ? { balance, asOf } : null
}
function mergeBalanceFields(target, source) {
  const targetCurrent = balancePair(target, '_account_balance', '_balance_as_of')
  const sourceCurrent = balancePair(source, '_account_balance', '_balance_as_of')
  // Newest current observation wins; on a tie the incoming row wins, as
  // before. A row carrying only a previous pair never promotes it.
  const current = sourceCurrent && (!targetCurrent || sourceCurrent.asOf >= targetCurrent.asOf)
    ? sourceCurrent : targetCurrent
  if (!current) return false
  const history = [targetCurrent, sourceCurrent,
    balancePair(target, '_previous_account_balance', '_previous_balance_as_of'),
    balancePair(source, '_previous_account_balance', '_previous_balance_as_of')]
    .filter((pair) => pair && pair.asOf < current.asOf)
    .sort((a, b) => (a.asOf < b.asOf ? 1 : a.asOf > b.asOf ? -1 : 0))
  const previous = history[0] || null
  let changed = false
  const write = (balanceField, asOfField, pair) => {
    const balance = pair ? pair.balance : undefined
    const asOf = pair ? pair.asOf : undefined
    if (target[balanceField] !== balance || target[asOfField] !== asOf) {
      if (pair) {
        target[balanceField] = balance
        target[asOfField] = asOf
      } else {
        delete target[balanceField]
        delete target[asOfField]
      }
      changed = true
    }
  }
  write('_account_balance', '_balance_as_of', current)
  write('_previous_account_balance', '_previous_balance_as_of', previous)
  return changed
}
function backfillMissing(target, source, exclude = []) {
  let changed = false
  for (const [field, val] of Object.entries(source)) {
    if (exclude.includes(field)) continue
    if (BALANCE_FIELDS.includes(field)) continue
    if (target[field] === undefined || target[field] === null
        || (field === '_bank_memo' && val && !target[field])) {
      target[field] = val
      changed = true
    }
  }
  if (!exclude.includes('_account_balance') && mergeBalanceFields(target, source)) {
    changed = true
  }
  return changed
}

/**
 * Merge freshly-scraped rows into the existing snapshot, dropping duplicates by
 * txnKey. Returns { merged, added, enriched, removed }. Existing duplicates
 * already stored in the snapshot (same key, same source) are collapsed too, so
 * a normal sync repairs a snapshot that accumulated them. Existing rows are
 * otherwise kept as-is (they already carry server-side categories); new rows
 * are appended; ids are reassigned.
 */
export function mergeSnapshots(existing, fresh) {
  const merged = []
  const byKey = new Map()
  let added = 0
  let enriched = 0
  let removed = 0
  const findMatch = (t) => (byKey.get(txnKey(t)) || []).find((row) => sameSource(row, t))
  const index = (t) => {
    const k = txnKey(t)
    if (!byKey.has(k)) byKey.set(k, [])
    byKey.get(k).push(t)
  }
  // Personal Isracard rows by key, so legacy joint copies can be dropped
  // whichever order the snapshot stores them in.
  const personalByKey = new Map()
  for (const t of [...(existing || []), ...fresh]) {
    if (isPersonalIsracard(t) && !personalByKey.has(txnKey(t))) {
      personalByKey.set(txnKey(t), t)
    }
  }
  for (const t of existing || []) {
    if (isLegacyJointIsracard(t) && personalByKey.has(txnKey(t))) {
      // Cross-source backfill must not copy the legacy row's identity tags
      // (_owner: 'joint', its _source_file, …) onto the surviving personal
      // row: a freshly scraped copy would then fail sameSource and be
      // appended again, recreating the duplicate this cleanup removes.
      backfillMissing(personalByKey.get(txnKey(t)), t, [...SOURCE_FIELDS, 'תאריך_חיוב', 'חודש_חיוב', ...BALANCE_FIELDS])
      removed++
      continue
    }
    const kept = findMatch(t)
    if (kept) {
      backfillMissing(kept, t)
      removed++
      continue
    }
    merged.push(t)
    index(t)
  }
  for (const t of fresh) {
    const existingRow = findMatch(t)
    if (existingRow) {
      // Same transaction — never double-count, but backfill any fields the
      // stored row is missing (e.g. account tags added in a later version).
      if (backfillMissing(existingRow, t)) enriched++
      continue
    }
    index(t)
    merged.push(t)
    added++
  }
  // Account-suffix inheritance. The last-four is an ACCOUNT attribute: the
  // scraper reports one card number per account and normalizeTxn stamps it
  // on that account's rows. A stored row the current scrape does not
  // reproduce (an imported statement row, or one whose feed form changed)
  // is therefore never matched above and never backfilled — it keeps no
  // suffix, and the dashboard's statement view then refuses to label the
  // whole cycle (a suffix-less row may be another card's). When this run's
  // fresh rows for a source file unanimously carry ONE suffix, stamp it
  // onto the source's stored card rows in the billing cycles this run
  // actually scraped. Two distinct fresh suffixes under one source file
  // mean the login serves several cards: inherit nothing, so a genuinely
  // mixed group stays unlabeled. Existing suffixes are never overwritten.
  const freshBySource = new Map()
  for (const t of fresh) {
    if (t['_is_bank_row'] === true || isMissing(t['ארבע ספרות אחרונות'])) continue
    const key = t['_source_file']
    if (isMissing(key)) continue
    if (!freshBySource.has(key)) freshBySource.set(key, { suffixes: new Set(), cycles: new Set() })
    const entry = freshBySource.get(key)
    entry.suffixes.add(t['ארבע ספרות אחרונות'])
    if (!isMissing(t['תאריך_חיוב'])) entry.cycles.add(canonicalTxnDate(t['תאריך_חיוב']))
  }
  for (const t of merged) {
    if (t['_is_bank_row'] === true || !isMissing(t['ארבע ספרות אחרונות'])) continue
    const entry = freshBySource.get(t['_source_file'])
    if (!entry || entry.suffixes.size !== 1) continue
    if (isMissing(t['תאריך_חיוב']) || !entry.cycles.has(canonicalTxnDate(t['תאריך_חיוב']))) continue
    t['ארבע ספרות אחרונות'] = [...entry.suffixes][0]
    enriched++
  }
  merged.forEach((t, i) => { t.id = i })
  return { merged, added, enriched, removed }
}

/**
 * Re-run the keyword catalog over the stored snapshot (no bank login).
 * שונות / invalid rows are re-categorized as before; additionally, for
 * EXPENSE rows the catalog is the source of truth — a stored category that
 * contradicts a current keyword hit is stale (an old catalog version or an
 * old AI guess; mergeSnapshots never overwrites stored fields) and is
 * repaired. Rows the catalog has no opinion on keep their stored category,
 * income rows are never second-guessed (one targeted exception: branch
 * deposits the old catalog stamped as withdrawals — see staleDeposit),
 * and user rules still win over everything. Returns the number of rows
 * re-categorized.
 */
const FOREIGN_SUFFIX_RE = /(?:^|\s)(?!IL(?:\s|$))[A-Z]{2}\s*$/
const HEBREW_RE = /[֐-׿]/
const TRIP_WINDOW_MS = 3 * 24 * 60 * 60 * 1000

export function refreshMiscCategories(txns, ruleMap) {
  // Trip anchors: rows the foreign rule confirmed as overseas spend (latin
  // only + trailing country code). A latin-only, non-exempt שונות row within
  // ±3 days of an anchor is the same trip with a truncated suffix — mirrors
  // the backend's apply_trip_window_heuristic.
  const anchorTimes = txns
    .filter((t) => {
      const d = String(t['תיאור'] || '')
      return t['קטגוריה'] === 'טיסות ותיירות' && !HEBREW_RE.test(d)
        && /[A-Za-z]/.test(d) && FOREIGN_SUFFIX_RE.test(d)
    })
    .map((t) => new Date(t['תאריך']).getTime())
    .filter((ms) => !isNaN(ms))

  const nearTrip = (t) => {
    const ms = new Date(t['תאריך']).getTime()
    if (isNaN(ms) || !anchorTimes.length) return false
    return anchorTimes.some((a) => Math.abs(a - ms) <= TRIP_WINDOW_MS)
  }

  let changed = 0
  for (const t of txns) {
    if (t._locked) continue
    const baseDesc = String(t['תיאור'] || '').replace(/\s*\(תשלום \d+\/\d+\)\s*$/, '').trim()
    // Old-taxonomy names in the stored snapshot are migrated in place first —
    // otherwise the validity check below would nuke them all to שונות.
    const [migCat, migSub] = migrateCategory(t['קטגוריה'], t['קטגוריה_משנה'])
    if (migCat !== (t['קטגוריה'] || '')) {
      t['קטגוריה'] = migCat
      if (migSub !== null) t['קטגוריה_משנה'] = migSub
      // Seed a subcategory under the new parent when the old one was dropped.
      if (!t['קטגוריה_משנה']) t['קטגוריה_משנה'] = subcategorize(migCat, baseDesc)
      changed++
    }
    const stored = t['קטגוריה'] || 'שונות'
    // Stale-row repair: rows the PRE-exemption foreign rule tagged as travel
    // (NETFLIX.COM … NL etc.) carry a "real" category, so keeping the stored
    // value would leave them wrong forever. Re-categorize them like שונות.
    const staleExemptTravel = stored === 'טיסות ותיירות'
      && !/[֐-׿]/.test(baseDesc) && isForeignExempt(baseDesc)
    // Stale-deposit repair: a branch deposit (הפקדת מזומן / הפקדת שיקים) is
    // money INTO the account, but the old catalog's bare 'מזומן' keyword (and
    // the check-withdrawal override for cheques) stamped such income rows as
    // משיכת מזומן / הוצאות שוטפות. Income rows are otherwise never
    // second-guessed here, so without this targeted repair the stored row
    // would stay a "withdrawal" forever. Only the deposit forms the catalog
    // now maps to העברת כספים qualify, and only on credit rows.
    const staleDeposit = Number(t['סכום']) > 0
      && (stored === 'משיכת מזומן' || stored === 'הוצאות שוטפות')
      && baseDesc.includes('הפקד') && (baseDesc.includes('מזומן') || baseDesc.includes('שיק'))
    // Invalid stored categories ('אחר' from early AI runs) are junk — treat
    // them as שונות so the current catalog re-categorizes them.
    const isMisc = stored === 'שונות' || !VALID_CATEGORIES.has(stored) || staleExemptTravel || staleDeposit
    const isExpense = Number(t['סכום']) < 0
    if (!isMisc && !isExpense) continue
    // Precedence: catalog > user rules > issuer sector > stored category.
    let category = applyRules(categorize(baseDesc), baseDesc, ruleMap)
    if (category === 'שונות') {
      if (isMisc) {
        // Same weak fallback as scrape time: the issuer's own sector, when the
        // row carries one, beats leaving it uncategorized.
        category = categoryFromIssuer(t['ענף_מקור']) || category
        if (category === 'שונות' && !HEBREW_RE.test(baseDesc) && /[A-Za-z]/.test(baseDesc)
            && !isForeignExempt(baseDesc) && nearTrip(t)) {
          category = 'טיסות ותיירות'
        }
      } else {
        // The catalog and the rules have no opinion on this stored expense —
        // keep what's stored.
        category = stored
      }
    }
    // An invalid stored category must not survive even when nothing matches —
    // reset it to שונות so the dashboard/AI treat it as uncategorized.
    const rule = ruleMap?.get(normalizeMerchant(baseDesc))
    const manual = rule?.source === 'manual' && rule.category === category
    if (category === stored && (!manual || (t['קטגוריה_משנה'] || '') === (rule.subcategory || ''))) continue
    t['קטגוריה'] = category
    // The old subcategory belonged to the old category — re-derive.
    t['קטגוריה_משנה'] = ruleSubcategory(category, baseDesc, ruleMap)
    changed++
  }
  return changed
}
