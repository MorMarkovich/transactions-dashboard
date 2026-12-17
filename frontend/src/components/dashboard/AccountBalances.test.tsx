// Dashboard home balance strip: shows each bank source's newest reported
// balance from /session-info, and renders nothing when there are none.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('../../services/api', () => ({
  transactionsApi: { getSessionInfo: vi.fn() },
}))
import { transactionsApi } from '../../services/api'
import AccountBalances from './AccountBalances'

const info = (balances: unknown) => ({ account_balances: balances }) as never

beforeEach(() => { vi.clearAllMocks() })

describe('AccountBalances', () => {
  it('shows every bank balance with its as-of date', async () => {
    vi.mocked(transactionsApi.getSessionInfo).mockResolvedValue(info([
      { source_file: 'בנק דיסקונט (מור)', balance: 4005.05, as_of: '2026-12-17' },
      { source_file: 'בנק הפועלים (שלי)', balance: 1200, as_of: '2026-12-15' },
    ]))
    render(<AccountBalances sessionId="sid" />)
    expect(await screen.findAllByText(/יתרת חשבון/)).toHaveLength(2)
    expect(screen.getByText(/4,005\.05/)).toBeVisible()
    expect(screen.getByText(/17\/12\/2026/)).toBeVisible()
    expect(screen.getByText(/1,200/)).toBeVisible()
    expect(screen.getByText('בנק הפועלים (שלי)')).toBeVisible()
  })

  it('renders nothing without balances or when the fetch fails', async () => {
    vi.mocked(transactionsApi.getSessionInfo).mockResolvedValue(info([]))
    const { container, rerender } = render(<AccountBalances sessionId="sid" />)
    await vi.waitFor(() => expect(transactionsApi.getSessionInfo).toHaveBeenCalledTimes(1))
    expect(container).toBeEmptyDOMElement()
    vi.mocked(transactionsApi.getSessionInfo).mockRejectedValue(new Error('expired'))
    rerender(<AccountBalances sessionId="sid" refreshKey={1} />)
    await vi.waitFor(() => expect(transactionsApi.getSessionInfo).toHaveBeenCalledTimes(2))
    expect(container).toBeEmptyDOMElement()
  })
})
