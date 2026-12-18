import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'

const signUp = vi.fn()
const resetPasswordForEmail = vi.fn()
const updateUser = vi.fn()
const getSession = vi.fn((..._args: unknown[]) => Promise.resolve({ data: { session: null } }))
const authSignOut = vi.fn()
vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: (...a: unknown[]) => getSession(...a),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      signUp: (...a: unknown[]) => signUp(...a),
      signInWithPassword: vi.fn(),
      signOut: (...a: unknown[]) => authSignOut(...a),
      resetPasswordForEmail: (...a: unknown[]) => resetPasswordForEmail(...a),
      updateUser: (...a: unknown[]) => updateUser(...a),
    },
  },
}))

import { AuthProvider, useAuth } from './AuthContext'

const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>

describe('signUp result handling', () => {
  beforeEach(() => signUp.mockReset())

  it('reports needsConfirmation when Supabase returns no session', async () => {
    signUp.mockResolvedValue({ data: { user: { identities: [{}] }, session: null }, error: null })
    const { result } = renderHook(() => useAuth(), { wrapper })
    expect(await result.current.signUp('a@b.co', 'secret1', 'A')).toEqual({ error: null, needsConfirmation: true })
  })

  it('does not ask for confirmation when a session comes back (confirm email off)', async () => {
    signUp.mockResolvedValue({ data: { user: { identities: [{}] }, session: { access_token: 't' } }, error: null })
    const { result } = renderHook(() => useAuth(), { wrapper })
    expect(await result.current.signUp('a@b.co', 'secret1', 'A')).toEqual({ error: null, needsConfirmation: false })
  })

  it('maps the obfuscated already-registered response to an error', async () => {
    signUp.mockResolvedValue({ data: { user: { identities: [] }, session: null }, error: null })
    const { result } = renderHook(() => useAuth(), { wrapper })
    expect((await result.current.signUp('a@b.co', 'secret1', 'A')).error).toBe('המייל כבר רשום')
  })
})

describe('resetPassword', () => {
  beforeEach(() => resetPasswordForEmail.mockReset())

  it('sends the recovery email with a redirect to the reset page', async () => {
    resetPasswordForEmail.mockResolvedValue({ error: null })
    const { result } = renderHook(() => useAuth(), { wrapper })
    await result.current.resetPassword('a@b.co')
    expect(resetPasswordForEmail).toHaveBeenCalledWith('a@b.co', {
      redirectTo: `${window.location.origin}/reset-password`,
    })
  })
})

describe('account updates', () => {
  beforeEach(() => updateUser.mockReset())

  it('updatePassword calls updateUser with the new password', async () => {
    updateUser.mockResolvedValue({ error: null })
    const { result } = renderHook(() => useAuth(), { wrapper })
    await result.current.updatePassword('secret1')
    expect(updateUser).toHaveBeenCalledWith({ password: 'secret1' })
  })

  it('updateDisplayName writes full_name to user metadata', async () => {
    updateUser.mockResolvedValue({ error: null })
    const { result } = renderHook(() => useAuth(), { wrapper })
    await result.current.updateDisplayName('Mor')
    expect(updateUser).toHaveBeenCalledWith({ data: { full_name: 'Mor' } })
  })

  it('updateEmail passes the new address through', async () => {
    updateUser.mockResolvedValue({ error: null })
    const { result } = renderHook(() => useAuth(), { wrapper })
    expect((await result.current.updateEmail('n@b.co')).error).toBeNull()
    expect(updateUser).toHaveBeenCalledWith({ email: 'n@b.co' })
  })

  it('updateEmail maps an already-registered error to Hebrew', async () => {
    updateUser.mockResolvedValue({ error: { message: 'Email address already registered' } })
    const { result } = renderHook(() => useAuth(), { wrapper })
    expect((await result.current.updateEmail('n@b.co')).error).toBe('המייל כבר רשום')
  })
})

describe('signOut', () => {
  const LAST = 'transactions-dashboard:last-session:user-1' // per-user scoped keys
  const SEEN = 'transactions-dashboard:snapshot-seen:user-1'

  beforeEach(() => {
    localStorage.clear()
    getSession.mockReset()
    authSignOut.mockReset()
    getSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' }, access_token: 't' } } } as never)
    authSignOut.mockResolvedValue({ error: null })
  })

  it('clears the per-user session pointers so the next sign-in restores fresh', async () => {
    localStorage.setItem(LAST, 'sess-1')
    localStorage.setItem(SEEN, '2026-12-18T12:00:00Z')
    localStorage.setItem('transactions-dashboard:last-session:user-2', 'sess-2')

    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user?.id).toBe('user-1'))
    await act(async () => { await result.current.signOut() })

    expect(authSignOut).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(LAST)).toBeNull()
    expect(localStorage.getItem(SEEN)).toBeNull()
    // Another user's pointers are not this sign-out's business.
    expect(localStorage.getItem('transactions-dashboard:last-session:user-2')).toBe('sess-2')
  })
})
