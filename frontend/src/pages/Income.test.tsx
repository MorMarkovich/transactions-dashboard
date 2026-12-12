import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { IncomeAnalysisData } from '../services/types'

const getIncomeAnalysis = vi.fn()
vi.mock('../lib/supabase', () => ({ supabase: {} }))
vi.mock('../services/api', () => ({
  transactionsApi: { getIncomeAnalysis: (...a: unknown[]) => getIncomeAnalysis(...a) },
}))
// Recharts needs layout sizes jsdom cannot provide; the charts are not under test here.
vi.mock('../components/charts/BarChart', () => ({ default: () => <div data-testid="bar-chart" /> }))

import Income from './Income'

const rows = [
  { id: 1, date: '2026-10-24', source: 'בנק פועלים משכורת', amount: 14500, category: 'שונות', subcategory: '', account: 'isracard', notes: 'תלוש אוקטובר', month: '10/2026' },
  { id: 2, date: '2026-10-23', source: 'FREELANCE PAYMENT', amount: 900, category: 'שונות', subcategory: '', account: 'isracard', notes: '', month: '10/2026' },
]
const payload: IncomeAnalysisData = {
  transactions: rows as IncomeAnalysisData['transactions'],
  total: 15400, count: 2, average: 7700,
  months: [{ name: '10/2026', value: 15400, count: 2 }],
  sources: [{ name: 'בנק פועלים משכורת', value: 14500, count: 1 }, { name: 'FREELANCE PAYMENT', value: 900, count: 1 }],
  categories: [{ name: 'שונות', value: 15400, count: 2 }],
} as IncomeAnalysisData

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/income?session_id=test-session']}>
      <Income />
    </MemoryRouter>,
  )
}

async function expandFirstRow() {
  await waitFor(() => expect(screen.getByText('כל ההכנסות (2)')).toBeTruthy())
  fireEvent.click(screen.getByText('בנק פועלים משכורת', { selector: 'td strong bdi' }).closest('tr')!)
  await waitFor(() => expect(screen.getByText('תלוש אוקטובר')).toBeTruthy())
}

describe('Income page interaction state', () => {
  beforeEach(() => {
    getIncomeAnalysis.mockReset()
    getIncomeAnalysis.mockResolvedValue(payload)
  })

  it('closes the expanded detail when a search filters its row out', async () => {
    renderPage()
    await expandFirstRow()
    fireEvent.change(screen.getByPlaceholderText('מקור, חשבון או הערה'), { target: { value: 'zzz-no-match' } })
    await waitFor(() => expect(screen.queryByText('תלוש אוקטובר')).toBeNull())
    expect(screen.getByText(/אין הכנסות שמתאימות/)).toBeTruthy()
  })

  it('keeps the expanded detail while its row still matches the search', async () => {
    renderPage()
    await expandFirstRow()
    fireEvent.change(screen.getByPlaceholderText('מקור, חשבון או הערה'), { target: { value: 'משכורת' } })
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByText('תלוש אוקטובר')).toBeTruthy()
  })

  it('closes the expanded detail when a server filter change removes its row', async () => {
    renderPage()
    await expandFirstRow()
    getIncomeAnalysis.mockResolvedValueOnce({ ...payload, transactions: [payload.transactions[1]], count: 1, total: 900, average: 900 })
    // open the source dropdown and pick FREELANCE
    const trigger = screen.getAllByRole('combobox', { expanded: false }).find((el) => el.getAttribute('aria-label') === 'מקור')!
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('option', { name: /FREELANCE PAYMENT/ }))
    await waitFor(() => expect(screen.queryByText('תלוש אוקטובר')).toBeNull())
  })

  it('shows a retryable error state instead of a misleading empty state when the load fails', async () => {
    getIncomeAnalysis.mockRejectedValueOnce(new Error('Network Error'))
    renderPage()
    await waitFor(() => expect(screen.getByText('לא הצלחנו לטעון את ההכנסות')).toBeTruthy())
    expect(screen.queryByText('אין הכנסות בסינון הזה')).toBeNull()
    expect(screen.queryByText('אין הכנסות להצגה')).toBeNull()
    // retry recovers
    fireEvent.click(screen.getByText('נסו שוב'))
    await waitFor(() => expect(screen.getByText('כל ההכנסות (2)')).toBeTruthy())
    expect(getIncomeAnalysis).toHaveBeenCalledTimes(2)
  })

  it('keeps showing the previous data with a warning when a refetch fails', async () => {
    renderPage()
    await waitFor(() => expect(screen.getByText('כל ההכנסות (2)')).toBeTruthy())
    getIncomeAnalysis.mockRejectedValueOnce(new Error('500'))
    const trigger = screen.getAllByRole('combobox', { expanded: false }).find((el) => el.getAttribute('aria-label') === 'מקור')!
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('option', { name: /FREELANCE PAYMENT/ }))
    await waitFor(() => expect(screen.getByText('העדכון האחרון נכשל - מוצגים הנתונים הקודמים.')).toBeTruthy())
    expect(screen.getByText('כל ההכנסות (2)')).toBeTruthy()
  })
})

it('marks possible repeated salaries and scopes search sums to visible rows', async () => {
  getIncomeAnalysis.mockResolvedValue({ ...payload, possible_salary_repeats: 1 })
  renderPage()
  expect(await screen.findByText(/חשש לכפל משכורות/)).toBeVisible()
  fireEvent.change(screen.getByPlaceholderText('מקור, חשבון או הערה'), { target: { value: 'freelance' } })
  expect(screen.getByText(/החיפוש חל על הרשימה/)).toHaveTextContent('900.00')
})

describe('income month attribution', () => {
  const shifted = {
    ...payload, transactions: [{...rows[0], date:'2026-10-30T12:00:00', month:'11/2026', category:'משכורת'}],
    months: [{name:'11/2026', value:14500, count:1}], count:1, total:14500, average:14500,
  }
  beforeEach(() => {
    sessionStorage.clear()
    getIncomeAnalysis.mockReset().mockResolvedValue(shifted)
  })

  it('identifies the actual transaction date separately from its assigned billing month', async () => {
    renderPage()
    await screen.findByText('כל ההכנסות (1)')
    expect(getIncomeAnalysis.mock.calls[0][1].date_type).toBe('billing')
    expect(screen.getByText(/30\/10\/2026/).closest('td')).toHaveTextContent(/חודש חיוב.*11\/2026/)
    expect(screen.getByRole('button',{name:'לפי חודש חיוב'})).toHaveAttribute('aria-pressed','true')
  })

  it('uses dashboard basis on entry and drops the selected month, keeping salaries when switching basis', async () => {
    sessionStorage.setItem('dash-date-type','transaction')
    getIncomeAnalysis.mockResolvedValue({...shifted, transactions:[{...shifted.transactions[0], month:'10/2026'}],months:payload.months})
    renderPage()
    await screen.findByText('כל ההכנסות (1)')
    expect(getIncomeAnalysis.mock.calls[0][1].date_type).toBe('transaction')
    fireEvent.click(screen.getByRole('button',{name:'משכורות בלבד'}))
    fireEvent.click(screen.getByRole('combobox',{name:'חודש'}))
    fireEvent.click(await screen.findByRole('option',{name:'10/2026'}))
    await waitFor(() => expect(getIncomeAnalysis.mock.calls.at(-1)?.[1].month).toBe('10/2026'))
    getIncomeAnalysis.mockResolvedValue(shifted)
    fireEvent.click(screen.getByRole('button',{name:'לפי חודש חיוב'}))
    await screen.findByText('11/2026')
    expect(getIncomeAnalysis.mock.calls.at(-1)?.[1]).toMatchObject({month:undefined,date_type:'billing',category:'משכורת'})
    expect(screen.getByRole('combobox',{name:'חודש'})).toHaveTextContent('כל החודשים')
    expect(screen.queryByText('10/2026')).toBeNull()
  })

  it('can compare actual deposits to shifted income without moving the dashboard month', async () => {
    renderPage()
    await screen.findByText('11/2026')
    getIncomeAnalysis.mockResolvedValue({...shifted, transactions:[{...shifted.transactions[0], month:'10/2026'}]})
    fireEvent.click(screen.getByRole('button',{name:'לפי תאריך ההפקדה'}))
    await screen.findByText('10/2026')
    expect(getIncomeAnalysis.mock.calls.at(-1)?.[1].date_type).toBe('posted')
    expect(sessionStorage.getItem('dash-date-type')).toBeNull()
  })

  it('never shows a stale month under a different basis after a failed switch', async () => {
    renderPage()
    await screen.findByText('11/2026')
    getIncomeAnalysis.mockRejectedValueOnce(new Error('network'))
    fireEvent.click(screen.getByRole('button',{name:'לפי חודש עסקה'}))
    await screen.findByText('לא הצלחנו לטעון את ההכנסות')
    expect(screen.queryByText('11/2026')).toBeNull()
    expect(screen.getByRole('button',{name:'לפי חודש עסקה'})).toHaveAttribute('aria-pressed','true')
  })
})
