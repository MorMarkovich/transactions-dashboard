// Bank-reported balance (יתרת עו"ש) on the data page: shown on the bank
// source file's card with its observation date, never on card files.
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Stable identity: a fresh object per render would retrigger the mount effect
// on every render (effect deps include `user`), starving timers and hanging.
const authUser = { id: 'user-bal' }
vi.mock('../lib/AuthContext', () => ({
  useAuth: () => ({ user: authUser }),
}))
vi.mock('../lib/supabase', () => ({ supabase: {} }))
vi.mock('../services/supabaseApi', () => ({
  supabaseApi: {
    saveTransactions: vi.fn().mockResolvedValue(undefined),
    deleteAllTransactions: vi.fn().mockResolvedValue(undefined),
    getManualIncomes: vi.fn().mockResolvedValue([]),
    getIncomes: vi.fn().mockResolvedValue([]),
    getStorageInfo: vi.fn().mockResolvedValue(null),
    getLatestSnapshotAt: vi.fn().mockResolvedValue(null),
  },
}))
vi.mock('../services/api', () => ({
  transactionsApi: {
    getSessionInfo: vi.fn().mockResolvedValue({ transaction_count: 75, total_rows: 75, total_expenses: 300, total_income: 110, expense_count: 17, income_count: 3, date_from: '2026-11-01', date_to: '2026-12-17', has_billing_date: false, months: ['2026-11', '2026-12'], columns: ['date', 'description', 'amount'], categories: [] }),
    getSessionFiles: vi.fn().mockResolvedValue({
      files: [
        { name: 'בנק דיסקונט (מור)', transaction_count: 65, expense_count: 40, income_count: 25, total_expenses: 100, total_income: 50, date_from: '2026-07-30', date_to: '2026-12-10', balance: 14560.79, balance_as_of: '2026-12-17T19:07:00.000Z' },
        { name: 'ישראכרט (מור)', transaction_count: 510, expense_count: 500, income_count: 10, total_expenses: 200, total_income: 60, date_from: '2026-03-01', date_to: '2026-12-17', balance: null, balance_as_of: null },
      ],
    }),
    deleteSessionFile: vi.fn().mockResolvedValue({ success: true, removed: 0, remaining: 75, message: 'ok' }),
    getTransactions: vi.fn().mockResolvedValue({ transactions: [] }),
    deleteSession: vi.fn().mockResolvedValue({}),
    getStorageInfo: vi.fn().mockRejectedValue(new Error('n/a')),
  },
}))

import DataManagement from './DataManagement'

describe('DataManagement bank balance display', () => {
  it('shows the balance with its as-of date on the bank file only', async () => {
    render(
      <MemoryRouter initialEntries={['/data?session_id=sess-bal']}>
        <DataManagement />
      </MemoryRouter>,
    )
    const label = await screen.findByText(/יתרת חשבון/)
    expect(label.textContent).toContain('14,560.79')
    expect(label.textContent).toContain('17/12/2026')
    // exactly one balance chip — the card file renders none
    expect(screen.getAllByText(/יתרת חשבון/)).toHaveLength(1)
  })
})
