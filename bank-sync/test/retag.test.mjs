import test from 'node:test'
import assert from 'node:assert/strict'
import { retagOwners, resolveAccount } from '../src/owner.js'

// The registry exactly as Mor's `npm run retag` printed it (18.12.2026):
// three accounts. Every other source in the snapshot — the legacy joint
// labels, the retired MAX card, manual imports — is NOT in it.
const ACCOUNTS = [
  { key: 'discount', provider: 'discount', owner: 'מור', label: 'בנק דיסקונט (מור)' },
  { key: 'isracard', provider: 'isracard', owner: 'מור', label: 'ישראכרט (מור)' },
  { key: 'isracard-2', provider: 'isracard-2', owner: 'שלי', label: 'ישראכרט (שלי)' },
]

const row = (over) => ({
  'תאריך': '2026-11-30', 'תיאור': 'עסקה', 'סכום': -100,
  '_provider': '', '_source_file': '', '_owner': '', '_is_bank_row': false,
  ...over,
})

test('resolveAccount matches only an exact registry label, never a bare provider', () => {
  assert.equal(resolveAccount(row({ '_source_file': 'ישראכרט (שלי)' }), ACCOUNTS)?.key, 'isracard-2')
  // Same provider as a registered account, but a legacy label → no match.
  assert.equal(resolveAccount(row({ '_provider': 'discount', '_source_file': 'בנק דיסקונט' }), ACCOUNTS), null)
  assert.equal(resolveAccount(row({ '_provider': 'isracard', '_source_file': 'ישראכרט (joint)' }), ACCOUNTS), null)
  assert.equal(resolveAccount(row({ '_provider': 'max', '_source_file': 'MAX (לאומי קארד) (מור)' }), ACCOUNTS), null)
  assert.equal(resolveAccount(row({ '_provider': 'discount', '_source_file': '' }), ACCOUNTS), null)
})

test('retag preserves stored owners for every non-registry source (Mor 18.12.2026 regression)', () => {
  const txns = [
    // Retired MAX card (Mor's): the old provider lookup found no account and
    // bare keyword detection dumped the row on משותף.
    row({ '_provider': 'max', '_source_file': 'MAX (לאומי קארד) (מור)', '_owner': 'מור', 'תיאור': 'קניון עזריאלי', 'סכום': -320 }),
    // Legacy joint Isracard copy: the old lookup resolved it to Mor's
    // registered Isracard account and stamped מור over 'joint'.
    row({ '_provider': 'isracard', '_source_file': 'ישראכרט (joint)', '_owner': 'joint', 'תיאור': 'סופר יהודה', 'סכום': -150 }),
    // Legacy label of the joint Discount account: stored owner is the
    // name-based split (משותף here) and must survive.
    row({ '_provider': 'discount', '_source_file': 'בנק דיסקונט', '_owner': 'משותף', '_is_bank_row': true, 'תיאור': 'עמלת חשבון', 'סכום': -25 }),
    // Shelly's salary credit in the joint Discount account — the exact row
    // shape that flipped to Mor (her income dropped ₪87,450 → ₪23,090).
    row({ '_provider': 'discount', '_source_file': 'בנק דיסקונט', '_owner': 'שלי', '_is_bank_row': true, 'תיאור': 'ישראכרט שכ משכורת', 'סכום': 15849, 'תאריך': '2026-04-30' }),
    // Manual import, provider not registered at all.
    row({ '_provider': 'manual-financing-cost', '_source_file': 'manual-financing-cost', '_owner': 'מור', 'תיאור': 'עלות מימון', 'סכום': -116 }),
    // No source file at all — nothing maps it, nothing touches it.
    row({ '_provider': 'discount', '_source_file': '', '_owner': 'שלי', 'סכום': 500 }),
  ]
  const changed = retagOwners(txns, ACCOUNTS, undefined)
  assert.equal(changed, 0)
  assert.deepEqual(txns.map((t) => t['_owner']), ['מור', 'joint', 'משותף', 'שלי', 'מור', 'שלי'])
})

test('retag still re-attributes rows whose source file is a registry label', () => {
  const txns = [
    // Mis-stored owner on Shelly's registered card → corrected to שלי.
    row({ '_provider': 'isracard-2', '_source_file': 'ישראכרט (שלי)', '_owner': 'מור', 'תיאור': 'שופרסל', 'סכום': -200 }),
    // Already correct → untouched and not counted.
    row({ '_provider': 'isracard', '_source_file': 'ישראכרט (מור)', '_owner': 'מור', 'תיאור': 'דלק', 'סכום': -250 }),
    // Untagged registry row → filled from the account owner.
    row({ '_provider': 'discount', '_source_file': 'בנק דיסקונט (מור)', '_owner': undefined, '_is_bank_row': true, 'תיאור': 'משיכת שיק', 'סכום': -7200 }),
  ]
  const changed = retagOwners(txns, ACCOUNTS, undefined)
  assert.equal(changed, 2)
  assert.deepEqual(txns.map((t) => t['_owner']), ['שלי', 'מור', 'מור'])
})

test('retag keeps its purpose: switching a registry account to משותף re-splits its rows by name', () => {
  const jointAccounts = [
    { key: 'discount', provider: 'discount', owner: 'משותף', label: 'בנק דיסקונט (מור)' },
  ]
  const txns = [
    row({ '_provider': 'discount', '_source_file': 'בנק דיסקונט (מור)', '_owner': 'מור', '_is_bank_row': true, 'תיאור': 'ישראכרט מש משכורת', 'סכום': 12062 }),
    row({ '_provider': 'discount', '_source_file': 'בנק דיסקונט (מור)', '_owner': 'מור', '_is_bank_row': true, 'תיאור': 'חיוב ארנונה', 'סכום': -800 }),
  ]
  const changed = retagOwners(txns, jointAccounts, undefined)
  assert.equal(changed, 2)
  assert.deepEqual(txns.map((t) => t['_owner']), ['שלי', 'משותף'])
})
