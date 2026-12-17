import type { MonthOverviewData } from '../services/types'

const monthNames = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
const israelMonthFormat = new Intl.DateTimeFormat('en-GB', {
  month: '2-digit', year: 'numeric', timeZone: 'Asia/Jerusalem',
})

// Both the summary and the drilldown must belong to the requested month.
// Reject an unusable response before any widget renders its rows or amounts.
export function validOverview(data: MonthOverviewData | null | undefined, month: string | null): data is MonthOverviewData {
  if (!month || !data || data.month !== month || !Number.isFinite(data.total_expenses)
    || !Number.isFinite(data.total_income) || !Number.isSafeInteger(data.transaction_count)
    || data.transaction_count < 0 || !Array.isArray(data.categories)
    || !data.categories.every(c => typeof c?.name === 'string' && Number.isFinite(c.expenses) && Number.isFinite(c.income))) return false
  const { cumulative_expenses: pace, settlement_comparisons: rows, breakdown, imported_bank_outflow: outflow } = data
  return (pace == null || (Array.isArray(pace) && pace.every(Number.isFinite)))
    && (rows == null || (Array.isArray(rows) && rows.every(row =>
      typeof row?.day === 'string' && typeof row.issuer === 'string' && typeof row.detail_owner === 'string'
      && [row.bank_cents, row.detail_cents, row.included_cents].every(Number.isSafeInteger))))
    && (breakdown == null || [breakdown.debits_cents, breakdown.refunds_cents].every(Number.isSafeInteger))
    && (outflow == null || [outflow.posted_debits_cents, outflow.issuer_debits_cents, outflow.other_debits_cents].every(Number.isSafeInteger))
    && (data.settlements == null || Number.isSafeInteger(data.settlements.unresolved_cents))
}

export function formatMonthLabel(month: string): string {
  const [number, year] = month.split('/')
  return `${monthNames[Number(number) - 1] ?? number} ${year}`
}

export function isOpenMonth(month: string, now = new Date()): boolean {
  const calendarMonth = israelMonthFormat.format(now)
  const [mm, yyyy] = month.split('/')
  const [currentMonth, currentYear] = calendarMonth.split('/')
  return Number(yyyy) * 12 + Number(mm) >= Number(currentYear) * 12 + Number(currentMonth)
}

/** A month entirely after the current calendar month (e.g. a billing cycle
 *  dated next month). The current month itself is open, not future. */
export function isFutureMonth(month: string, now = new Date()): boolean {
  const calendarMonth = israelMonthFormat.format(now)
  const [mm, yyyy] = month.split('/')
  const [currentMonth, currentYear] = calendarMonth.split('/')
  return Number(yyyy) * 12 + Number(mm) > Number(currentYear) * 12 + Number(currentMonth)
}

/** Calendar predecessor, never the previous populated month. */
export function previousMonth(month: string): string | null {
  const match = /^(0[1-9]|1[0-2])\/(\d{4})$/.exec(month)
  if (!match) return null
  const m = Number(match[1]), y = Number(match[2])
  return `${String(m === 1 ? 12 : m - 1).padStart(2, '0')}/${m === 1 ? y - 1 : y}`
}
export function spendingChange(current: number, previous: number) {
  const amount = (Math.round(current * 100) - Math.round(previous * 100)) / 100
  return { amount, percent: previous > 0 ? amount / previous * 100 : null }
}
export function categoryChanges(current: MonthOverviewData, previous: MonthOverviewData) {
  const names = new Set([...current.categories, ...previous.categories].map(c => c.name))
  return [...names].map(name => {
    const now = current.categories.find(c => c.name === name)?.expenses ?? 0
    const before = previous.categories.find(c => c.name === name)?.expenses ?? 0
    return { name, now, before, ...spendingChange(now, before) }
  }).filter(c => c.amount !== 0).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, 5)
}
