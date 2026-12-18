// Rotate ONLY the dashboard sync token — e.g. after the current one was
// shared somewhere it shouldn't have been (pasted into a chat, a screenshot).
// Generates a fresh token in the OS keychain and leaves every other secret
// (bank logins, Supabase auth, account registry) untouched, unlike
// `npm run secrets:clear` which wipes everything and forces a full setup.
//
// Run: `npm run token:rotate`. Afterwards paste the new token into the
// dashboard, and restart `npm run serve` if it is running — the server reads
// the token once at startup, so it keeps expecting the old one until then.
import { pathToFileURL } from 'node:url'
import crypto from 'node:crypto'
import { runSafeEntry } from './safe-errors.js'

// Same format setup.js generates: 32 random bytes as hex.
export function generateSyncToken() {
  return crypto.randomBytes(32).toString('hex')
}

// Storage is injectable ({ getSecret, setSecret, tokenKey }) so tests can use
// an in-memory keychain; the CLI passes the real keychain helpers and the
// SYNC_TOKEN_KEY constant from secrets.js. Only tokenKey is ever written.
export async function rotateSyncToken({ getSecret, setSecret, tokenKey }) {
  const previous = await getSecret(tokenKey)
  let token = generateSyncToken()
  while (token === previous) token = generateSyncToken()
  await setSecret(tokenKey, token)
  return { token, replaced: Boolean(previous) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runSafeEntry(async () => {
    const { withLocalSyncLock } = await import('./local-sync-lock.js')
    const { getSecret, setSecret, SYNC_TOKEN_KEY } = await import('./secrets.js')
    await withLocalSyncLock(async () => {
      const { token, replaced } = await rotateSyncToken({ getSecret, setSecret, tokenKey: SYNC_TOKEN_KEY })
      console.log(replaced ? '✓ Sync token rotated.' : '✓ New sync token created.')
      console.log('\nYour new sync token (paste it into the dashboard when prompted):\n')
      console.log('  ' + token + '\n')
      console.log('Note: if the local sync server (`npm run serve`) is running, restart it —')
      console.log('it reads the token once at startup and still expects the old one.')
    })
  })
}
