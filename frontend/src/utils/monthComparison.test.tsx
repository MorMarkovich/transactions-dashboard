import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { previousMonth, spendingChange, categoryChanges, isOpenMonth } from './monthComparison'
import MonthlyPulse from '../components/dashboard/MonthlyPulse'
import { transactionsApi } from '../services/api'
vi.mock('../services/api', () => ({ transactionsApi: { scopeSession: vi.fn(), getMonthOverview: vi.fn() } }))
const current = {month:'10/2026', total_expenses:200, total_income:500, transaction_count:3, categories:[{name:'אוכל',expenses:200,income:0}]}
const prior = {month:'09/2026', total_expenses:100, total_income:500, transaction_count:2, categories:[{name:'אוכל',expenses:100,income:0}]}
const props = {userId:'test-user',sessionId:'sid',month:'10/2026',overview:current,loading:false,dateType:'billing' as const,owner:null,category:'',subcategories:[],refreshKey:0,onApplyView:vi.fn(),onCategory:vi.fn(),onTransactions:vi.fn()}
beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); vi.mocked(transactionsApi.scopeSession).mockResolvedValue('scoped'); vi.mocked(transactionsApi.getMonthOverview).mockResolvedValue(prior) })
describe('calendar comparisons', () => {
  it('crosses year boundaries', () => expect(previousMonth('01/2026')).toBe('12/2025'))
  it('does not skip a missing month', () => expect(previousMonth('10/2026')).toBe('09/2026'))
  it('rejects malformed months', () => { expect(previousMonth('13/2026')).toBeNull(); expect(previousMonth('x')).toBeNull() })
  it('never invents a percentage from zero', () => expect(spendingChange(200,0)).toEqual({amount:200,percent:null}))
  it('handles decreases and unchanged spend', () => { expect(spendingChange(50,100).percent).toBe(-50); expect(spendingChange(100,100).amount).toBe(0) })
  it('marks an open reporting period in Israel across midnight', () => {
    const midnightInIsrael = new Date('2026-04-30T21:01:00Z')
    expect(isOpenMonth('04/2026', midnightInIsrael)).toBe(false)
    expect(isOpenMonth('05/2026', midnightInIsrael)).toBe(true)
  })
  it('includes categories removed since last month', () => expect(categoryChanges({...current,categories:[]},prior)[0].amount).toBe(-100))
})
describe('MonthlyPulse', () => {
  it('shows three exact amounts and a negative net', () => {
    const {container}=render(<MonthlyPulse {...props} overview={{...current,total_expenses:39184.66,total_income:32071.59,transaction_count:143}}/>);
    expect(container.querySelector('.finance-balance-hero .finance-spending')?.textContent).toContain('39,184.66');
    expect(container.querySelectorAll('.finance-kpis .finance-kpi')).toHaveLength(2);
    expect(container.querySelector('.finance-income')?.textContent).toContain('32,071.59');
    expect(container.querySelector('.finance-net')?.textContent).toContain('-₪7,113.07');
    expect(container.querySelector('.finance-net .amount-negative')).toBeInTheDocument();
  })
  it('uses the same scope and date basis for comparison', async () => { render(<MonthlyPulse {...props} category="אוכל" subcategories={['סופרים קטנים']} owner="מור"/>); await waitFor(() => expect(transactionsApi.getMonthOverview).toHaveBeenCalledWith('scoped','09/2026','billing',expect.any(AbortSignal))); expect(transactionsApi.scopeSession).toHaveBeenCalledWith('sid','מור',expect.any(AbortSignal),'אוכל',['סופרים קטנים']) })
  it('opens the category drilldown', async () => { render(<MonthlyPulse {...props}/>); fireEvent.click(await screen.findByRole('button',{name:/אוכל/})); expect(props.onCategory).toHaveBeenCalledWith('אוכל', '10/2026') })
  it('saves and reapplies filters without pinning the month', async () => { render(<MonthlyPulse {...props} category="אוכל"/>); fireEvent.click(screen.getByText('תצוגות שמורות')); fireEvent.change(screen.getByLabelText('שם התצוגה'),{target:{value:'בית'}}); fireEvent.click(screen.getByText('שמור תצוגה')); fireEvent.click(screen.getByRole('button',{name:'בית'})); expect(props.onApplyView).toHaveBeenCalledWith(expect.objectContaining({name:'בית',category:'אוכל'})); expect(JSON.parse(localStorage.getItem('dashboard-views:test-user')!)[0]).not.toHaveProperty('month'); fireEvent.click(screen.getByLabelText('מחק תצוגה בית')); expect(localStorage.getItem('dashboard-views:test-user')).toBe('[]') })
  it('shows missing history instead of a fabricated comparison', async () => { vi.mocked(transactionsApi.getMonthOverview).mockResolvedValue({...prior,total_income:0,transaction_count:0}); render(<MonthlyPulse {...props}/>); expect(await screen.findByText('אין עסקאות בחודש הקודם להשוואה')).toBeInTheDocument() })
  it('does not show stale current month amounts', () => { render(<MonthlyPulse {...props} month="11/2026" loading={true}/>); expect(screen.queryByText('₪200.00')).not.toBeInTheDocument(); expect(screen.getByText('מעדכנים את הסיכום')).toBeInTheDocument() })
  it('surfaces a comparison request failure', async () => { vi.mocked(transactionsApi.getMonthOverview).mockRejectedValue(new Error('offline')); render(<MonthlyPulse {...props}/>); expect(await screen.findByText('ההשוואה אינה זמינה כרגע')).toBeInTheDocument() })
})


it('labels incomplete spending when bank settlements do not have a reliable match', () => {
  render(<MonthlyPulse {...props} overview={{...current, settlements: {
    currency: 'ILS', matched_import_cents: 0, unresolved_cents: 22032, bank_only_cents: 0,
  }}} />)
  const notice = screen.getByRole('status')
  expect(notice.textContent).toContain('220.32')
  expect(notice.textContent).toContain('גובה הפער עדיין לא ידוע')
  expect(notice.textContent).toContain('לא נוספו שוב להוצאות')
})


it('shows the net with a partial caveat but withholds ratio, changes and pace when current spending is partial', async () => {
  const { container } = render(<MonthlyPulse {...props} overview={{...current, cumulative_expenses: [100, 200], settlements: {
    currency: 'ILS', matched_import_cents: 0, unresolved_cents: 22032, bank_only_cents: 0,
  }}} />)
  expect(container.querySelector('.finance-net')?.textContent).toContain('300.00')
  expect(screen.getByText('סיכום חלקי')).toBeVisible()
  expect(screen.queryByText(/לא זמין/)).toBeNull()
  expect(screen.queryByText('הוצאות ביחס להכנסות')).not.toBeInTheDocument()
  expect(await screen.findByText(/ההשוואה לא מוצגת/)).toBeVisible()
  expect(container.querySelector('.finance-delta')).toBeNull()
})

it('withholds comparisons with a partial prior month but keeps a complete current net', async () => {
  vi.mocked(transactionsApi.getMonthOverview).mockResolvedValue({...prior, settlements: {
    currency: 'ILS', matched_import_cents: 0, unresolved_cents: 100, bank_only_cents: 0,
  }})
  const { container } = render(<MonthlyPulse {...props} />)
  expect(await screen.findByText(/ההשוואה לא מוצגת/)).toBeVisible()
  expect(container.querySelector('.finance-net')?.textContent).toContain('300.00')
  expect(container.querySelector('.finance-delta')).toBeNull()
})

it('shows a partial scope notice without leaking the excluded owner amount', () => {
  render(<MonthlyPulse {...props} owner="Example owner" overview={{...current, spending_partial: true, settlements: {
    currency: 'ILS', matched_import_cents: 0, unresolved_cents: 0, bank_only_cents: 0,
  }}} />)
  expect(screen.getByRole('status')).toHaveTextContent('יש חיובי אשראי בבנק')
  expect(screen.getByRole('status')).not.toHaveTextContent('₪')
  expect(screen.getByText('סיכום חלקי')).toBeVisible()
  expect(screen.queryByText(/לא זמין/)).toBeNull()
})

const bankRows = [
  { issuer: 'דוגמה', day: '2026-10-02', detail_owner: 'א', bank_cents: 10000, detail_cents: 10972, included_cents: 8972 },
  { issuer: 'דוגמה', day: '2026-10-10', detail_owner: 'ב', bank_cents: 2520, detail_cents: 3095, included_cents: 3095 },
]
const unlinked = { ...current, spending_partial: true, settlement_comparisons: bankRows, settlements: {
  currency: 'ILS' as const, matched_import_cents: 0, unresolved_cents: 12520, bank_only_cents: 700,
} }

it('distinguishes bank charges from the gap and from included spending', () => {
  render(<MonthlyPulse {...props} overview={unlinked}/>)
  const message = screen.getByRole('status')
  expect(message).toHaveTextContent(/15.47.*יותר/)
  for (const amount of ['125.20', '140.67', '120.67']) expect(message).toHaveTextContent(amount)
  fireEvent.click(screen.getByText('פירוט לפי מועד חיוב'))
  expect(screen.getByText(/^9\.72$/u, {normalizer: s => s.replace(/[^0-9.]/g, '')})).toBeVisible()
  expect(screen.getByText(/5\.75/)).toBeVisible()
  expect(screen.getByText('סיכום חלקי')).toBeVisible()
  expect(screen.queryByText(/לא זמין/)).toBeNull()
})

it('does not turn offsetting gaps into a verified match', () => {
  const rows = [{...bankRows[0],detail_cents:10100},{...bankRows[1],detail_cents:2420}]
  render(<MonthlyPulse {...props} overview={{...unlinked,settlement_comparisons:rows}}/>)
  expect(screen.getByRole('status')).toHaveTextContent('יש פערים בין מועדי החיוב')
})

it('hides all account comparison amounts on owner, category or transaction filters', () => {
  const {rerender} = render(<MonthlyPulse {...props} owner="א" overview={unlinked}/>)
  for (const extra of [{owner:'א'},{category:'אוכל'},{dateType:'transaction' as const}]) {
    rerender(<MonthlyPulse {...props} {...extra} overview={unlinked}/>)
    expect(screen.getByRole('status')).not.toHaveTextContent('₪')
    expect(screen.queryByText('פירוט לפי מועד חיוב')).toBeNull()
  }
})

describe('paired monthly chart', () => {
  const data = [
    { month: prior.month, amount: prior.total_expenses, income: prior.total_income },
    { month: current.month, amount: current.total_expenses, income: current.total_income, spending_partial: true },
  ]
  const chartProps = { ...props, months: data, onSelect: vi.fn(), onCompare: vi.fn() }

  it('keeps both amounts mounted through partial, loading, complete, failed and partial months', async () => {
    const { rerender } = render(<MonthlyPulse {...chartProps} overview={unlinked}/>)
    const panel = screen.getByRole('region', { name: 'הכנסות מול הוצאות' })
    const month = screen.getByRole('button', { name: /אוקטובר.*הוצאות חלקיות.*₪200.00.*הכנסות.*₪500.00/ })
    const other = screen.getByRole('button', { name: /ספטמבר.*₪100.00/ })
    expect(panel.querySelectorAll('.finance-plot .finance-expense-marker')).toHaveLength(2)
    expect(panel.querySelectorAll('.finance-plot .finance-income-marker')).toHaveLength(2)
    expect(month.querySelector('.finance-expense-marker')).toHaveAttribute('data-warning', 'true')
    expect(panel).toHaveTextContent('עמודות מפוספסות')
    fireEvent.click(other.querySelector('.finance-income-marker')!)
    expect(chartProps.onSelect).toHaveBeenCalledWith(prior.month)
    rerender(<MonthlyPulse {...chartProps} month={prior.month} overview={unlinked} loading/>)
    expect(other).toHaveAttribute('aria-pressed', 'true')
    expect(month).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByText(/גובה הפער/)).toBeNull()
    rerender(<MonthlyPulse {...chartProps} month={prior.month} overview={prior}/>)
    expect(other).toBeInTheDocument()
    expect(panel).toContainElement(month)
    fireEvent.click(month.querySelector('.finance-expense-marker')!)
    expect(chartProps.onSelect).toHaveBeenLastCalledWith(current.month)
    rerender(<MonthlyPulse {...chartProps} overview={null}/>)
    expect(month).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('נתוני החודש אינם זמינים.')).toBeVisible()
    rerender(<MonthlyPulse {...chartProps} overview={unlinked}/>)
    expect(month).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'הכנסות מול הוצאות' })).toBe(panel)
    expect(await screen.findByText(/ההשוואה לא מוצגת/)).toBeVisible()
  })

  it('keeps the series available if detail is malformed and avoids an empty message during scope loading', () => {
    const { rerender } = render(<MonthlyPulse {...chartProps} months={[]} loading/>)
    expect(screen.getByText(/טוענים את נתוני החודשים/)).toBeVisible()
    expect(screen.queryByText(/אין פעילות חודשית/)).toBeNull()
    rerender(<MonthlyPulse {...chartProps} overview={{ ...current, total_income: NaN }}/>)
    expect(screen.getByText('נתוני החודש אינם זמינים.')).toBeVisible()
    expect(screen.getByRole('button', { name: /אוקטובר.*₪500.00/ })).toBeVisible()
    expect(screen.queryByText(/NaN/)).toBeNull()
  })

  it('does not turn flagged months into complete months when detail and series disagree', () => {
    const { rerender } = render(<MonthlyPulse {...chartProps} />)
    expect(screen.getByText('סיכום חלקי')).toBeVisible()
    expect(screen.queryByText(/לא זמין/)).toBeNull()
    expect(screen.queryByLabelText('הוצאות ביחס להכנסות')).toBeNull()
    rerender(<MonthlyPulse {...chartProps} months={[{ ...data[1], spending_partial: false }]} overview={unlinked}/>)
    expect(screen.getByRole('button', { name: /הוצאות חלקיות.*₪200.00/ })).toBeVisible()
    expect(screen.queryByLabelText('הוצאות ביחס להכנסות')).toBeNull()
  })

  it('flags possible salary and debit duplicates independently without computing a misleading net', () => {
    const months = [
      { ...data[0], possible_debit_repeats: 2 },
      { ...data[1], spending_partial: false, possible_salary_repeats: 1 },
    ]
    render(<MonthlyPulse {...chartProps} months={months}/>)
    const pay = screen.getByRole('button', { name: /חשש לכפל משכורות/ })
    const debit = screen.getByRole('button', { name: /חשש לכפל חיובים/ })
    expect(debit.querySelector('.finance-expense-marker')).toHaveAttribute('data-warning')
    expect(pay.querySelector('.finance-income-marker')).toHaveAttribute('data-warning')
    expect(pay.querySelector('.finance-expense-marker')).not.toHaveAttribute('data-warning')
    expect(screen.getByText('נדרשת בדיקת שכר')).toBeVisible()
    expect(screen.queryByLabelText('הוצאות ביחס להכנסות')).toBeNull()
    expect(screen.getByText(/ההשוואה לא מוצגת/)).toBeVisible()
  })

  it('shows zero, missing and net refunds distinctly, and discards the prior filter on an empty scope', () => {
    const months = [
      { month: prior.month, amount: -28.22, income: 0 },
      { month: current.month, amount: 100 },
    ]
    const { rerender } = render(<MonthlyPulse {...chartProps} months={months} overview={null}/>)
    const negative = screen.getByRole('button', { name: /הוצאות.*-₪28.22.*הכנסות.*₪0/ })
    expect(negative.querySelector('.finance-expense-marker')).toHaveAttribute('data-direction', 'negative')
    expect(negative.querySelector('.finance-income-marker')).toHaveTextContent('0')
    const missing = screen.getByRole('button', { name: /הכנסות ללא נתון/ })
    expect(missing.querySelector('.finance-income-marker')).toHaveTextContent('?')
    rerender(<MonthlyPulse {...chartProps} owner="א" months={[]} overview={null}/>)
    expect(screen.getByText(/אין פעילות חודשית/)).toBeVisible()
    expect(negative).not.toBeInTheDocument()
    expect(missing).not.toBeInTheDocument()
  })

  it('plots a partial month\'s recorded expenses but withholds a repeat-flagged income series', () => {
    const months = [{ ...data[1], possible_salary_repeats: 1 }]
    render(<MonthlyPulse {...chartProps} months={months}/>)
    fireEvent.click(screen.getByRole('button', { name: 'מגמה' }))
    // Expenses: the partial month is plotted (flagged), so no empty message.
    expect(screen.queryByText(/אין מספיק נתונים להצגת המגמה/)).toBeNull()
    expect(screen.getByText(/חודשים עם סיכום חלקי מוצגים לפי ההוצאות שנקלטו/)).toBeVisible()
    // Income: suspected duplicate salaries keep the series withheld.
    fireEvent.click(screen.getByRole('button', { name: 'הכנסות' }))
    expect(screen.getByText(/אין מספיק נתונים להצגת המגמה/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /אוקטובר.*חשש לכפל משכורות/ }))
    expect(chartProps.onSelect).toHaveBeenCalledWith(current.month)
    fireEvent.click(screen.getByRole('button', { name: 'עמודות' }))
    expect(screen.getByRole('button', { name: /הוצאות חלקיות.*₪200.00/ })).toBeVisible()
  })
})
