import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { generateSyncToken, rotateSyncToken } from '../src/rotate-token.js'

// In-memory stand-in for the OS keychain (keytar returns null when missing).
function fakeStorage(seed = {}) {
  const map = new Map(Object.entries(seed))
  return {
    map,
    tokenKey: 'sync:token',
    getSecret: async (k) => map.get(k) ?? null,
    setSecret: async (k, v) => { map.set(k, v) },
  }
}

test('generateSyncToken matches the setup format (32 random bytes as hex)', () => {
  const a = generateSyncToken()
  const b = generateSyncToken()
  assert.match(a, /^[0-9a-f]{64}$/)
  assert.match(b, /^[0-9a-f]{64}$/)
  assert.notEqual(a, b)
})

test('rotateSyncToken replaces only the sync token and leaves other secrets untouched', async () => {
  const storage = fakeStorage({
    'sync:token': 'old-token',
    'supabase:auth': '{"email":"a@b.c","password":"pw"}',
    'cred:isracard': '{"userId":"x"}',
    accounts: '[]',
  })
  const { token, replaced } = await rotateSyncToken(storage)
  assert.equal(replaced, true)
  assert.match(token, /^[0-9a-f]{64}$/)
  assert.notEqual(token, 'old-token')
  assert.equal(storage.map.get('sync:token'), token)
  assert.equal(storage.map.get('supabase:auth'), '{"email":"a@b.c","password":"pw"}')
  assert.equal(storage.map.get('cred:isracard'), '{"userId":"x"}')
  assert.equal(storage.map.get('accounts'), '[]')
  assert.equal(storage.map.size, 4)
})

test('rotateSyncToken creates a token when none exists yet', async () => {
  const storage = fakeStorage()
  const { token, replaced } = await rotateSyncToken(storage)
  assert.equal(replaced, false)
  assert.match(token, /^[0-9a-f]{64}$/)
  assert.equal(storage.map.get('sync:token'), token)
  assert.equal(storage.map.size, 1)
})

test('token:rotate is registered and setup points at it instead of secrets:clear', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.scripts['token:rotate'], 'node src/rotate-token.js')
  const setup = readFileSync(new URL('../src/setup.js', import.meta.url), 'utf8')
  assert.ok(setup.includes('npm run token:rotate'))
  assert.equal(setup.includes('To rotate it, run `npm run secrets:clear`'), false)
})
