// Owner attribution. Each account has a default owner (its cardholder). A
// JOINT account (owner 'משותף') holds both people's salaries and shared
// spending, so its rows are attributed by name/keyword where possible.

export const JOINT = 'משותף'

// Seeded from the salaries we've seen; fully overridable via OWNER_KEYWORDS.
// Keyword match (case-insensitive substring) on the description.
// Shelly's salary credit appears under both wordings: the bank wrote
// 'ישראכרט מש משכורת' through Aug 2026 and switched to 'ישראכרט שכ משכורת'
// from Oct 2026 — keep both, or her newer salaries fall through to משותף.
export const DEFAULT_OWNER_KEYWORDS = {
  'מור': ['מור', 'mor', 'בנק פועלים משכורת'],
  'שלי': ['שלי', 'shelly', 'ישראכרט מש משכורת', 'ישראכרט שכ משכורת'],
}

/**
 * Decide the owner of a transaction.
 *  - Personal account (owner set and not JOINT) → that owner, always.
 *  - Joint account → match a person's keyword in the description, else JOINT.
 */
export function detectOwner(description, accountOwner, ownerKeywords = DEFAULT_OWNER_KEYWORDS) {
  if (accountOwner && accountOwner !== JOINT) return accountOwner
  const desc = String(description || '').toLowerCase()
  for (const [owner, kws] of Object.entries(ownerKeywords || {})) {
    if ((kws || []).some((k) => desc.includes(String(k).toLowerCase()))) return owner
  }
  return JOINT
}

// Categorize/attribute on the clean merchant name (installment suffix
// stripped), matching how normalize.js attributes the row at scrape time.
function baseDescription(desc) {
  return String(desc || '').replace(/\s*\(תשלום \d+\/\d+\)\s*$/, '').trim()
}

// Find the registry account a stored row came from (used by `npm run retag`).
// A row belongs to a registry account ONLY when its stored _source_file is
// exactly that account's label — the label normalizeTxn stamps at scrape
// time, so this is precisely the set of rows a fresh sync would attribute to
// that account.
//
// Matching by provider instead was a regression: the registry holds ONE
// Discount account, so every Discount-sourced row — including the legacy
// 'בנק דיסקונט' rows of the joint account, whose salaries are split by
// name — resolved to it and was stamped with its personal owner; rows whose
// provider is not registered at all (MAX, manual imports) fell through to
// bare keyword detection and mostly landed on משותף. Sync never does this to
// stored rows (mergeSnapshots backfills missing fields only, and _owner is
// part of a row's source identity), so retag must not either.
export function resolveAccount(txn, accounts) {
  return (accounts || []).find((a) => a.label && a.label === txn['_source_file']) || null
}

// Re-attribute owners in place, mirroring normalizeTxn for registry-mapped
// rows (personal account → its owner; joint → name-detected). Rows whose
// source file is not in the registry keep their stored _owner untouched.
// Returns how many rows changed.
export function retagOwners(txns, accounts, ownerKeywords) {
  let changed = 0
  for (const t of txns) {
    const acct = resolveAccount(t, accounts)
    if (!acct) continue
    const newOwner = detectOwner(baseDescription(t['תיאור']), acct.owner, ownerKeywords)
    if (t['_owner'] !== newOwner) { t['_owner'] = newOwner; changed++ }
  }
  return changed
}

// Parse OWNER_KEYWORDS env (JSON like {"מור":["mor"],"שלי":["shelly"]}).
export function parseOwnerKeywords(raw) {
  if (!raw) return DEFAULT_OWNER_KEYWORDS
  try {
    const obj = JSON.parse(raw)
    return obj && typeof obj === 'object' ? obj : DEFAULT_OWNER_KEYWORDS
  } catch {
    return DEFAULT_OWNER_KEYWORDS
  }
}
