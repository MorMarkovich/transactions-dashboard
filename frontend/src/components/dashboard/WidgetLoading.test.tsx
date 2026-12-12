import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { transactionsApi } from '../../services/api'
import type { CardCycle, CardStatements, TransactionResponse } from '../../services/types'
import { validOverview } from '../../utils/monthComparison'
import { formatCurrency } from '../../utils/formatting'
import ActivityFeed from './ActivityFeed'
import MonthlyPulse from './MonthlyPulse'
import MonthlyCategories from './MonthlyCategories'

vi.mock('../../services/api', () => ({
  transactionsApi: {
    scopeSession: vi.fn(), getMonthOverview: vi.fn(), getCardStatements: vi.fn(), getTransactions: vi.fn(),
  },
}))

const october = { month: '10/2025', total_expenses: 110, total_income: 503.71, transaction_count: 1, categories: [] }
const september = { ...october, month: '09/2025', total_expenses: 200 }
const monthly = [september, october].map(row => ({ month: row.month, amount: row.total_expenses, income: row.total_income }))
const scope = {
  sessionId: 'sample', scopedSessionId: 'sample-person', owner: 'א', category: '', subcategories: [],
  dateType: 'billing' as const, month: october.month,
}
const pulse = {
  ...scope, userId: 'demo', refreshKey: 0, months: monthly, loading: false, overview: october,
  onApplyView: vi.fn(), onCategory: vi.fn(), onSelect: vi.fn(), onTransactions: vi.fn(),
}
const cycle: CardCycle = {
  card: 1, issuer: 'MAX', owner: 'א', last_four: '1234', billing_date: '2025-10-10',
  charges_cents: 11000, credits_cents: 0, spending_cents: 11000, rows: [],
}
const statements: CardStatements = {
  cycles: [cycle, { ...cycle, billing_date: '2025-09-04', owner: 'ב', charges_cents: 20000, spending_cents: 20000 }],
  skipped: 0, pending: 0,
}
const activity: TransactionResponse = {
  total: 1, transactions: [{ id: 1, תיאור: 'חיוב ישן', תאריך: '2025-10-10', קטגוריה: 'אוכל', סכום: -110 }],
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(transactionsApi.scopeSession).mockResolvedValue('sample-person')
  vi.mocked(transactionsApi.getMonthOverview).mockResolvedValue(september)
  vi.mocked(transactionsApi.getCardStatements).mockResolvedValue(statements)
  vi.mocked(transactionsApi.getTransactions).mockResolvedValue(activity)
})

it('uses the selected chart amounts while detail loads but never fabricates net or reveals the previous breakdown', () => {
  const { container, rerender } = render(<MonthlyPulse {...pulse} loading overview={september}/>)
  expect(container.querySelector('.finance-main-amount')).toHaveTextContent('110.00')
  expect(container.querySelector('.finance-income')).toHaveTextContent('503.71')
  expect(container.querySelector('.finance-net')).not.toHaveTextContent('₪')
  expect(screen.getByText('טוענים את פירוט החודש')).toBeVisible()
  expect(screen.queryByText(/עסקאות הוצאה/)).toBeNull()
  rerender(<MonthlyPulse {...pulse} loading months={[{ month: october.month, amount: 0 }]}/>)
  expect(container.querySelector('.finance-main-amount')).not.toHaveTextContent('₪')
  rerender(<MonthlyPulse {...pulse} loading={false} overview={null}/>)
  expect(container.querySelector('.finance-main-amount')).not.toHaveTextContent('₪')
})

it('never shows the old scope or issues scoped requests until the new owner scope resolves', async () => {
  const feed = { ...scope, onOpen: vi.fn(), onAll: vi.fn() }
  const { container, rerender } = render(<>
    <MonthlyPulse {...pulse} scopedSessionId={null} onCards={vi.fn()}/>
    <ActivityFeed {...feed} scopedSessionId={null}/>
  </>)
  await screen.findByText('טוענים את נתוני החודשים…')
  expect(container.querySelector('.finance-main-amount')).not.toHaveTextContent('₪')
  expect(screen.queryByText('אין חודש נבחר')).toBeNull()
  expect(screen.queryByText('אין מחזורי חיוב לבחירה הזו')).toBeNull()
  expect(transactionsApi.getMonthOverview).not.toHaveBeenCalled()
  expect(transactionsApi.getTransactions).not.toHaveBeenCalled()
  rerender(<><MonthlyPulse {...pulse} onCards={vi.fn()}/><ActivityFeed {...feed}/></>)
  await screen.findByText('חיוב ישן')
  expect(transactionsApi.getTransactions).toHaveBeenCalledWith(scope.scopedSessionId, expect.objectContaining({ month: october.month }), expect.any(AbortSignal))
  expect(transactionsApi.getMonthOverview).toHaveBeenCalledWith(scope.scopedSessionId, september.month, 'billing', expect.any(AbortSignal))
  expect(transactionsApi.scopeSession).not.toHaveBeenCalled()
})

it('reuses a single wallet across owner/month changes, resets after refresh and cannot expose another user’s cards', async () => {
  const onCards = vi.fn()
  const { container, rerender } = render(<MonthlyPulse {...pulse} onCards={onCards}/>)
  const card = await screen.findByRole('button', { name: 'פתיחת מחזור החיוב' })
  fireEvent.click(card)
  expect(onCards).toHaveBeenLastCalledWith(cycle)
  const next = { ...pulse, month: september.month, overview: september, owner: 'ב', scopedSessionId: 'sample-other' }
  rerender(<MonthlyPulse {...next} onCards={onCards}/>)
  expect(container.querySelector('.wallet-summary')).toHaveTextContent('200.00')
  fireEvent.click(screen.getByRole('button', { name: 'פתיחת מחזור החיוב' }))
  expect(onCards).toHaveBeenLastCalledWith(statements.cycles[1])
  expect(transactionsApi.getCardStatements).toHaveBeenCalledTimes(1)
  vi.mocked(transactionsApi.getCardStatements).mockResolvedValue({ ...statements, cycles: [] })
  rerender(<MonthlyPulse {...next} userId="other" onCards={onCards}/>)
  expect(container.querySelector('.wallet-summary')).toBeNull()
  await screen.findByText('אין מחזורי חיוב לבחירה הזו')
  rerender(<MonthlyPulse {...next} userId="other" refreshKey={1} onCards={onCards}/>)
  await waitFor(() => expect(transactionsApi.getCardStatements).toHaveBeenCalledTimes(3))
})

it('recovers a failed wallet independently of the current comparison', async () => {
  vi.mocked(transactionsApi.getCardStatements).mockRejectedValueOnce(new Error('temporary'))
  render(<MonthlyPulse {...pulse} onCards={vi.fn()}/>)
  fireEvent.click(await screen.findByRole('button', { name: 'טעינה חוזרת של האשראי' }))
  await screen.findByRole('button', { name: 'פתיחת מחזור החיוב' })
  expect(transactionsApi.getCardStatements).toHaveBeenCalledTimes(2)
  expect(transactionsApi.getMonthOverview).toHaveBeenCalledTimes(1)
})

it('does not queue a comparison that a partial month already rules out', async () => {
  const { container } = render(<MonthlyPulse {...pulse} months={[{ ...monthly[0], spending_partial: true }, monthly[1]]}/>)
  await screen.findByText(/ההשוואה לא מוצגת/)
  expect(container.querySelector('.finance-comparison')).toHaveAttribute('aria-busy', 'false')
  expect(transactionsApi.getMonthOverview).not.toHaveBeenCalled()
})

it('opens refunds in the selected month and removed categories in the previous one', async () => {
  vi.mocked(transactionsApi.getMonthOverview).mockResolvedValue({
    ...september, categories: [{ name: 'טיולים', expenses: 200, income: 0 }],
  })
  render(<MonthlyPulse {...pulse} overview={{ ...october, total_expenses: -11, categories: [{ name: 'אוכל', expenses: -11, income: 0 }] }}/>)
  fireEvent.click(await screen.findByRole('button', { name: /אוכל/ }))
  expect(pulse.onCategory).toHaveBeenLastCalledWith('אוכל', october.month)
  fireEvent.click(screen.getByRole('button', { name: /טיולים/ }))
  expect(pulse.onCategory).toHaveBeenLastCalledWith('טיולים', september.month)
})

it('does not display clickable rows from the previous selection during a pending or failed replacement', async () => {
  const props = { ...scope, onOpen: vi.fn(), onAll: vi.fn() }
  const { rerender } = render(<ActivityFeed {...props}/>)
  await screen.findByText('חיוב ישן')
  vi.mocked(transactionsApi.getTransactions)
    .mockRejectedValueOnce(new Error('temporary'))
    .mockResolvedValueOnce({ ...activity, transactions: [{ ...activity.transactions[0], תיאור: 'חיוב חדש', תאריך: '2025-09-08' }] })
  rerender(<ActivityFeed {...props} month={september.month}/>)
  expect(screen.queryByText('חיוב ישן')).toBeNull()
  await screen.findByText('טעינת התנועות נכשלה')
  fireEvent.click(screen.getByRole('button', { name: 'נסו שוב' }))
  await screen.findByText('חיוב חדש')
  expect(screen.queryByText('חיוב ישן')).toBeNull()
  expect(transactionsApi.getTransactions).toHaveBeenLastCalledWith(scope.scopedSessionId, expect.objectContaining({ month: september.month }), expect.any(AbortSignal))
  expect(transactionsApi.scopeSession).not.toHaveBeenCalled()
})

it('keeps shekel cent precision, signs and zero across repeated formatting', () => {
  expect([3000, -1234.56, 0, 0.04].map(value => formatCurrency(value, true))).toEqual([
    '\u2066+₪3,000.00\u2069', '\u2066-₪1,234.56\u2069', '\u2066₪0\u2069', '\u2066+₪0.04\u2069',
  ])
})

it('rejects wrong-period or malformed details before any category or settlement rows render', () => {
  expect(validOverview({ ...october, cumulative_expenses: [0, -1.5, 110] }, october.month)).toBe(true)
  expect(validOverview(september, october.month)).toBe(false)
  expect(validOverview({ ...october, categories: [{ name: 'בילוי', expenses: NaN, income: 0 }] }, october.month)).toBe(false)
  expect(validOverview({ ...october, cumulative_expenses: [Infinity] }, october.month)).toBe(false)
  expect(validOverview({ ...october, transaction_count: -1 }, october.month)).toBe(false)
  expect(validOverview({ ...october, settlement_comparisons: JSON.parse('[null]') }, october.month)).toBe(false)
})

it('ignores late feed responses even when a transport resolves a cancelled request', async () => {
  let finish!: (value: TransactionResponse) => void
  const slow = new Promise<TransactionResponse>(resolve => { finish = resolve })
  vi.mocked(transactionsApi.getTransactions).mockReturnValueOnce(slow)
    .mockResolvedValueOnce({ ...activity, transactions: [{ ...activity.transactions[0], תיאור: 'זיכוי חדש', סכום: 57, _is_refund: true }] })
  render(<ActivityFeed {...scope} onOpen={vi.fn()} onAll={vi.fn()}/>)
  fireEvent.click(screen.getByRole('button', { name: 'זיכויים' }))
  await screen.findByText('זיכוי חדש')
  expect(vi.mocked(transactionsApi.getTransactions).mock.calls[0][2]?.aborted).toBe(true)
  await act(async () => { finish(activity); await slow })
  expect(screen.queryByText('חיוב ישן')).toBeNull()
  expect(screen.getByRole('button', { name: 'זיכויים', pressed: true })).toBeVisible()
  expect(screen.getByText('זיכוי חדש')).toBeVisible()
})

it('suppresses category shares for either a partial series or suspected duplicate debits in the detail', () => {
  const props = { month: october.month, loading: false, failed: false, onRetry: vi.fn(), onCategory: vi.fn() }
  const data = { ...october, categories: [{ name: 'קניות', expenses: 110, income: 0 }] }
  const { rerender } = render(<MonthlyCategories {...props} overview={data} partial/>)
  expect(screen.getByText(/סיכום חלקי/)).toBeVisible()
  expect(screen.queryByText(/100%/)).toBeNull()
  const breakdown = { debits_cents: 11000, refunds_cents: 0, possible_debit_repeats: 1, possible_salary_repeats: 0 }
  rerender(<MonthlyCategories {...props} overview={{ ...data, breakdown }}/>)
  expect(screen.queryByText(/100%/)).toBeNull()
  expect(screen.getByRole('button', { name: /קניות/ })).toHaveTextContent('110.00')
  rerender(<MonthlyCategories {...props} overview={data}/>)
  expect(screen.getByText('100%')).toBeVisible()
})
