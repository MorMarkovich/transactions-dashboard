import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { CardStatements } from '../services/types'

const getCardStatements = vi.fn()
vi.mock('../lib/supabase', () => ({ supabase: {} }))
vi.mock('../services/supabaseApi', () => ({
  supabaseApi: new Proxy({}, { get: () => vi.fn().mockResolvedValue([]) }),
}))
vi.mock('../services/api', () => ({
  transactionsApi: { getCardStatements: (...a: unknown[]) => getCardStatements(...a) },
}))

import Cards from './Cards'
import { FilterProvider } from '../context/FilterContext'

// Mirrors the live payload after the per-suffix statement split: Shelly's
// December cycle arrives as TWO groups that share owner, issuer, card (null)
// and billing_date and differ only by last_four — 9688 (the bulk) and 7934
// (the single ₪39.90 orphan charge). Before last_four joined cardKey, both
// groups shared one identity: the 9688 pill rendered twice and the 7934 pill
// could never be selected.
const payload: CardStatements = {
  skipped: 0,
  pending: 0,
  cycles: [
    {
      owner: 'מור', issuer: 'ישראכרט', card: null, last_four: '2478',
      billing_date: '2026-12-10', charges_cents: 779221, credits_cents: 0, spending_cents: 779221,
      rows: [{ day: '2026-12-01', merchant: 'עסק של מור', amount_cents: -779221, included: true, category: 'שונות' }],
    },
    {
      owner: 'שלי', issuer: 'ישראכרט', card: null, last_four: '9688',
      billing_date: '2026-12-02', charges_cents: 979685, credits_cents: 0, spending_cents: 979685,
      rows: [{ day: '2026-11-20', merchant: 'עסק של שלי', amount_cents: -979685, included: true, category: 'שונות' }],
    },
    {
      owner: 'שלי', issuer: 'ישראכרט', card: null, last_four: '7934',
      billing_date: '2026-12-02', charges_cents: 3990, credits_cents: 0, spending_cents: 3990,
      rows: [{ day: '2026-11-12', merchant: 'מחסני השוק- ז׳בוטינסקי', amount_cents: -3990, included: true, category: 'מזון' }],
    },
  ],
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/cards?session_id=test-session']}>
      <FilterProvider>
        <Cards />
      </FilterProvider>
    </MemoryRouter>,
  )
}

function pillList() {
  return screen.getByRole('group', { name: 'כרטיס ומועד חיוב' })
}

async function awaitPills() {
  await waitFor(() => expect(screen.queryByRole('group', { name: 'כרטיס ומועד חיוב' })).toBeTruthy())
  return within(pillList()).getAllByRole('button')
}

describe('Cards page — per-suffix statement groups', () => {
  beforeEach(() => {
    getCardStatements.mockReset()
    getCardStatements.mockResolvedValue(payload)
    sessionStorage.clear()
  })

  it('renders exactly one pill per statement group, suffixes 2478/9688/7934', async () => {
    renderPage()
    const pills = await awaitPills()
    expect(pills).toHaveLength(3)
    const texts = pills.map(p => p.textContent || '')
    expect(texts.filter(t => t.includes('9688'))).toHaveLength(1)
    expect(texts.filter(t => t.includes('2478'))).toHaveLength(1)
    expect(texts.filter(t => t.includes('7934'))).toHaveLength(1)
  })

  it('selecting the 7934 pill shows its single ₪39.90 charge, not the 9688 group', async () => {
    renderPage()
    const pills = await awaitPills()
    const pill7934 = pills.find(p => (p.textContent || '').includes('7934'))!
    fireEvent.click(pill7934)
    await waitFor(() => expect(screen.getByText('מחסני השוק- ז׳בוטינסקי')).toBeTruthy())
    expect(screen.queryByText('עסק של שלי')).toBeNull()
    expect(pill7934.getAttribute('aria-pressed')).toBe('true')
  })

  it('selecting the 9688 pill shows the 9688 group, not the 7934 charge', async () => {
    renderPage()
    const pills = await awaitPills()
    const pill9688 = pills.find(p => (p.textContent || '').includes('9688'))!
    fireEvent.click(pill9688)
    await waitFor(() => expect(screen.getByText('עסק של שלי')).toBeTruthy())
    expect(screen.queryByText('מחסני השוק- ז׳בוטינסקי')).toBeNull()
    expect(pill9688.getAttribute('aria-pressed')).toBe('true')
  })
})
