// Domain-3 audit: transaction filters & exports (synthetic, local).
// These tests assert CORRECT behavior. Failures demonstrate live bugs in main.
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { Link, MemoryRouter } from 'react-router-dom'
import { vi, describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import Transactions from './Transactions'
import { FilterProvider, useDashboardFilters } from '../context/FilterContext'
import { transactionsApi } from '../services/api'

vi.mock('../lib/AuthContext', async () => {
  const { createContext } = await import('react')
  return {
    useAuth: () => ({ user: { id: 'u1', email: 'qa@example.com' }, session: null }),
    // FilterContext reads the raw context to tolerate a missing provider.
    AuthContext: createContext(undefined),
  }
})

// The page tree pulls in supabaseApi; keep the client construction out of jsdom.
vi.mock('../lib/supabase', () => ({ supabase: {} }))
vi.mock('../services/supabaseApi', () => ({
  supabaseApi: new Proxy({}, { get: () => vi.fn().mockResolvedValue([]) }),
}))

vi.mock('../services/api', () => ({
  transactionsApi: {
    getOwners: vi.fn().mockResolvedValue([]),
    getCategories: vi.fn().mockResolvedValue(['מזון', 'שונות']),
    getCategoryCatalog: vi.fn().mockResolvedValue({ subcategories: {} }),
    scopeSession: vi.fn().mockImplementation(async (id: string) => id),
    getTransactions: vi.fn().mockResolvedValue({
      transactions: [{ id: 1, תאריך: '2026-01-12', תיאור: 'סופר', קטגוריה: 'מזון', סכום: -100 }],
      total: 1, total_amount: 100, avg_transaction: 100,
      expense_count: 0, income_count: 0, total_expenses: 0, total_income: 0,
      median_transaction: 0, max_transaction: null, min_transaction: null,
      category_breakdown: [], date_from: null, date_to: null,
    }),
    exportTransactions: vi.fn().mockResolvedValue(new Blob(['x'])),
  },
}))

const api = transactionsApi as unknown as {
  getTransactions: ReturnType<typeof vi.fn>
  exportTransactions: ReturnType<typeof vi.fn>
}

// Keep the browser API available through React Testing Library's unmount.
beforeAll(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }))
afterAll(() => vi.unstubAllGlobals())

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  localStorage.clear()
  if (!window.matchMedia) {
    window.matchMedia = (q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })
  }
  window.URL.createObjectURL = vi.fn(() => 'blob:mock')
  window.URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  vi.restoreAllMocks()
})

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/transactions?session_id=s1']}>
      <FilterProvider>
        <Transactions />
      </FilterProvider>
    </MemoryRouter>,
  )
}

function lastCallFilters() {
  const calls = api.getTransactions.mock.calls
  return calls[calls.length - 1][1] as Record<string, unknown>
}

describe('combined filters: date chip + search', () => {
  it('keeps the date range when the user types a search after picking a date chip', async () => {
    renderPage()
    await waitFor(() => expect(api.getTransactions).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('button', { name: 'החודש' }))
    await waitFor(() => expect(lastCallFilters().start_date).toBeTruthy())
    const chipStart = lastCallFilters().start_date
    const chipEnd = lastCallFilters().end_date

    fireEvent.change(screen.getByPlaceholderText('חיפוש עסקאות...'), { target: { value: 'סופר' } })
    await waitFor(() => expect(lastCallFilters().search).toBe('סופר'), { timeout: 2000 })

    // CORRECT behavior: date range from the chip must survive the search.
    expect(lastCallFilters().start_date).toBe(chipStart)
    expect(lastCallFilters().end_date).toBe(chipEnd)
    expect(screen.getByRole('button', { name: 'החודש' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'הכל' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('keeps the date range when applying amount filters from the advanced panel after a chip', async () => {
    renderPage()
    await waitFor(() => expect(api.getTransactions).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('button', { name: 'החודש' }))
    await waitFor(() => expect(lastCallFilters().start_date).toBeTruthy())
    const chipStart = lastCallFilters().start_date

    fireEvent.click(screen.getByRole('button', { name: /מתקדם/ }))
    fireEvent.change(screen.getByPlaceholderText('מינימום'), { target: { value: '100' } })
    fireEvent.click(screen.getByRole('button', { name: 'החל סינון' }))
    await waitFor(() => expect(lastCallFilters().min_amount).toBe(100))

    expect(lastCallFilters().start_date).toBe(chipStart)
  })
})

describe('export parity', () => {
  it('exports exactly the filtered set the user sees (search/date/amount filters included)', async () => {
    renderPage()
    await waitFor(() => expect(api.getTransactions).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('button', { name: 'החודש' }))
    await waitFor(() => expect(lastCallFilters().start_date).toBeTruthy())
    const { start_date, end_date } = lastCallFilters()

    fireEvent.change(screen.getByPlaceholderText('חיפוש עסקאות...'), { target: { value: 'סופר' } })
    await waitFor(() => expect(lastCallFilters().search).toBe('סופר'), { timeout: 2000 })

    fireEvent.click(screen.getByRole('button', { name: /מתקדם/ }))
    fireEvent.change(screen.getByPlaceholderText('מינימום'), { target: { value: '50' } })
    fireEvent.change(screen.getByPlaceholderText('מקסימום'), { target: { value: '500' } })
    fireEvent.click(screen.getByRole('button', { name: 'החל סינון' }))
    await waitFor(() => expect(lastCallFilters().min_amount).toBe(50))

    const button = screen.getByRole('button', { name: 'ייצוא לאקסל' })
    await waitFor(() => expect(button).toBeEnabled())
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    fireEvent.click(button)
    await waitFor(() => expect(api.exportTransactions).toHaveBeenCalled())

    const exportFilters = api.exportTransactions.mock.calls[0][1] as Record<string, unknown>
    // CORRECT behavior: export carries the same active filters as the list.
    expect(exportFilters).toMatchObject({ search: 'סופר' })
    expect(exportFilters).toMatchObject({ min_amount: 50, max_amount: 500 })
    expect(exportFilters).toMatchObject({ start_date, end_date })
    expect(exportFilters).not.toHaveProperty('page_size')
    expect(download.mock.contexts[0]).toHaveProperty('download', 'transactions.xlsx')
  })
})

describe('date chips use the local calendar day', () => {
  it('chip החודש starts on the first of the current LOCAL month', async () => {
    renderPage()
    await waitFor(() => expect(api.getTransactions).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'החודש' }))
    await waitFor(() => expect(lastCallFilters().start_date).toBeTruthy())
    const now = new Date()
    const expected = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
    expect(lastCallFilters().start_date).toBe(expected)
  })

  it('chip היום sends the current LOCAL day', async () => {
    renderPage()
    await waitFor(() => expect(api.getTransactions).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'היום' }))
    await waitFor(() => expect(lastCallFilters().start_date).toBeTruthy())
    const now = new Date()
    const expected = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    expect(lastCallFilters().start_date).toBe(expected)
    expect(lastCallFilters().end_date).toBe(expected)
  })
})


it('uses separate saved paging and search for each owner in a monthly drilldown', async () => {
  function Switch() {
    const { setOwner } = useDashboardFilters()
    return <button onClick={() => setOwner('Example owner')}>Switch owner</button>
  }
  sessionStorage.setItem('tx-view:v1:s1:billing:05/2026', JSON.stringify({ page: 3, filters: { search: 'other scope' } }))
  render(
    <MemoryRouter initialEntries={['/transactions?session_id=s1&month=05%2F2026&date_type=billing']}>
      <FilterProvider><Switch /><Transactions /></FilterProvider>
    </MemoryRouter>,
  )
  await waitFor(() => expect(lastCallFilters()).toMatchObject({ search: 'other scope', month: '05/2026', date_type: 'billing' }))
  fireEvent.click(screen.getByRole('button', { name: 'Switch owner' }))
  await waitFor(() => expect(lastCallFilters()).toMatchObject({ page: 1, search: undefined, month: '05/2026', date_type: 'billing' }))
})

it('keeps a date chip selected when leaving a dashboard month for a custom range', async () => {
  render(
    <MemoryRouter initialEntries={['/transactions?session_id=s1&month=05%2F2026&date_type=billing']}>
      <FilterProvider><Transactions /></FilterProvider>
    </MemoryRouter>,
  )
  await waitFor(() => expect(lastCallFilters().month).toBe('05/2026'))
  fireEvent.click(screen.getByRole('button', {name: 'היום'}))
  await waitFor(() => expect(lastCallFilters().month).toBeUndefined())
  expect(lastCallFilters().start_date).toBeTruthy()
  expect(lastCallFilters().start_date).toEqual(lastCallFilters().end_date)
})

it('sorts all pages and exports the same ordering', async () => {
  renderPage()
  const button = await screen.findByRole('columnheader', {name: /סכום/})
  fireEvent.click(button.querySelector('button')!)
  await waitFor(() => expect(lastCallFilters()).toMatchObject({sort_by: 'סכום', sort_order: 'asc', page: 1}))
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const exportButton = screen.getByRole('button', { name: 'ייצוא לאקסל' })
  await waitFor(() => expect(exportButton).toBeEnabled())
  fireEvent.click(exportButton)
  await waitFor(() => expect(api.exportTransactions).toHaveBeenCalled())
  expect(api.exportTransactions.mock.calls[0][1]).toMatchObject({sort_by: 'סכום', sort_order: 'asc'})
  download.mockRestore()
})

it('entering a dashboard month from the same route never intersects the previous date chip', async () => {
  render(<MemoryRouter initialEntries={['/transactions?session_id=s1']}>
    <FilterProvider>
      <Link to="/transactions?session_id=s1&month=05%2F2026&date_type=billing">Monthly</Link>
      <Transactions/>
    </FilterProvider>
  </MemoryRouter>)
  fireEvent.click(screen.getByRole('button', {name:'היום'}))
  await waitFor(() => expect(lastCallFilters().start_date).toBeTruthy())
  fireEvent.click(screen.getByText('Monthly'))
  await waitFor(() => expect(lastCallFilters().month).toBe('05/2026'))
  expect(lastCallFilters().start_date).toBeUndefined()
  expect(lastCallFilters().end_date).toBeUndefined()
})

it('rejects a malformed month instead of fetching all periods', async () => {
  render(<MemoryRouter initialEntries={['/transactions?session_id=s1&month=13%2F2026&date_type=billing']}>
    <FilterProvider><Transactions/></FilterProvider>
  </MemoryRouter>)
  expect(screen.getByRole('alert')).toHaveTextContent(/חודש/)
  expect(api.getTransactions).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', {name:'הצגת כל החודשים'}))
  await waitFor(() => expect(api.getTransactions).toHaveBeenCalled())
})

it('preserves the ledger kind and the billing month across owners', async () => {
  vi.mocked(transactionsApi.getOwners).mockResolvedValueOnce(['A','B'])
  vi.mocked(transactionsApi.scopeSession).mockImplementationOnce(async id=>id).mockImplementationOnce(async id=>id).mockImplementationOnce(async (id,owner) => id+'::'+owner)
  render(<MemoryRouter initialEntries={['/transactions?session_id=s1&month=05%2F2026&date_type=billing']}>
    <FilterProvider><Transactions/></FilterProvider>
  </MemoryRouter>)
  fireEvent.click(await screen.findByRole('button',{name:'זיכויים'}))
  await waitFor(() => expect(lastCallFilters().ledger_kind).toBe('refunds'))
  fireEvent.click(screen.getByRole('button',{name:'B'}))
  await waitFor(() => expect(api.getTransactions.mock.calls.at(-1)?.[0]).toBe('s1::B'))
  expect(lastCallFilters()).toMatchObject({month:'05/2026', date_type:'billing', ledger_kind:'refunds'})
})

it('does not relabel the previous results when the active request is cancelled', async () => {
  vi.spyOn(console,'error').mockImplementation(()=>{})
  renderPage()
  await screen.findAllByText('סופר')
  api.getTransactions.mockRejectedValueOnce(Object.assign(new Error('cancelled'),{name:'CanceledError'}))
  fireEvent.click(screen.getByRole('button',{name:'זיכויים'}))
  await waitFor(() => expect(api.getTransactions).toHaveBeenCalledTimes(2))
  expect(screen.queryAllByText('סופר')).toHaveLength(0)
  expect(screen.getByRole('alert')).toHaveTextContent(/לא ניתן לטעון/)
})
