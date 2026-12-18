import test from 'node:test'
import assert from 'node:assert/strict'
import { detectOwner, JOINT } from '../src/owner.js'

// The joint Discount account is registered משותף, so its rows are split by
// salary keywords. The bank renamed Shelly's salary wording mid-2026:
// 'ישראכרט מש משכורת' through Aug, 'ישראכרט שכ משכורת' from Oct. Both must
// attribute to שלי, or her newer salaries silently land on משותף.
test('detectOwner attributes both Isracard salary wordings to שלי in a joint account', () => {
  assert.equal(detectOwner('ישראכרט שכ משכורת', JOINT), 'שלי')
  assert.equal(detectOwner('ישראכרט מש משכורת', JOINT), 'שלי')
})

test('detectOwner still attributes Mor salary to מור in a joint account', () => {
  assert.equal(detectOwner('בנק פועלים משכורת', JOINT), 'מור')
})

test('detectOwner leaves unkeyworded joint-account rows on משותף', () => {
  assert.equal(detectOwner('העברת BIT', JOINT), 'משותף')
  // The שכ wording must not leak onto unrelated Isracard rows.
  assert.equal(detectOwner('ישראכרט גביה', JOINT), 'משותף')
})

test('detectOwner personal account still wins over keywords', () => {
  assert.equal(detectOwner('ישראכרט שכ משכורת', 'מור'), 'מור')
})
