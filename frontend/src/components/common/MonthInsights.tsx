import { useState } from 'react'
import { ArrowLeftRight, ChartColumn } from 'lucide-react'
import type { CategoryMonthlyComparisonData, RawMonthlyData } from '../../services/types'
import { formatCurrency } from '../../utils/formatting'
import { formatMonthLabel, isFutureMonth, isOpenMonth, previousMonth } from '../../utils/monthComparison'
import HistoryPlot from '../dashboard/HistoryPlot'

const cents = (amount: number) => Math.round(amount * 100)
const money = (value: number) => <bdi dir="ltr">{formatCurrency(value / 100)}</bdi>
const change = (value: number) => <bdi dir="ltr" className={value > 0 ? 'higher-cost' : value < 0 ? 'lower-cost' : ''}>{value > 0 ? '+' : ''}{formatCurrency(value / 100)}</bdi>

export function MonthDifference({ data, basis }: { data: CategoryMonthlyComparisonData; basis: string }) {
  const [pair, setPair] = useState<string[]>([])
  const partial = data.partial_months ?? []
  // Same month list the rest of the comparison page offers: every month with
  // a recorded total, up to and including the current month. Partial months
  // (statement detail not fully matched yet) stay selectable with their
  // recorded totals and are marked †; future months (e.g. a billing cycle
  // dated next month) are not selectable at all.
  const selectable = data.months.filter(month =>
    !isFutureMonth(month) && Number.isFinite(data.month_totals[month]))
  if (selectable.length < 2) return null
  // Defaults prefer the last two finished months; the current (open) month
  // is selectable but never the silent default, and a partial month is not
  // the default either while two complete finished months exist.
  const complete = selectable.filter(month => !isOpenMonth(month))
  const solid = complete.filter(month => !partial.includes(month))
  const defaults = solid.length >= 2 ? solid : complete.length >= 2 ? complete : selectable
  const a = selectable.includes(pair[0]) ? pair[0] : defaults[defaults.length - 2]
  const b = selectable.includes(pair[1]) && pair[1] !== a ? pair[1]
    : (defaults.filter(m => m !== a).at(-1) ?? selectable.filter(m => m !== a).at(-1)!)
  const delta = cents(data.month_totals[b]) - cents(data.month_totals[a])
  const differences = data.categories.map(row => ({
    name: row.name,
    delta: cents(row.months[b]?.amount ?? 0) - cents(row.months[a]?.amount ?? 0),
  })).filter(row => row.delta !== 0).sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))
  const leaders = differences.slice(0, 4)
  const rest = delta - leaders.reduce((sum, row) => sum + row.delta, 0)
  function picker(month: string, other: string, first: boolean) {
    return <label>{first ? 'חודש בסיס' : 'חודש להשוואה'}
      <select value={month} onChange={e => setPair(first ? [e.target.value, b] : [a, e.target.value])}>
        {selectable.map(m => <option key={m} disabled={m === other} value={m}>{formatMonthLabel(m)}{partial.includes(m) ? ' †' : ''}</option>)}
      </select>
      {money(cents(data.month_totals[month]))}
    </label>
  }
  return <section className="plan-pane month-difference">
    <div>
      <h2><ArrowLeftRight size={20}/> מה השתנה בהוצאות?</h2>
      <div className="pair-controls">
        {picker(a, b, true)}
        <button aria-label="החלפת חודשים" onClick={() => setPair([b, a])}><ArrowLeftRight size={17}/></button>
        {picker(b, a, false)}
      </div>
      <small>לפי תאריך {basis === 'billing' ? 'חיוב' : 'עסקה'} · לפי התנועות שנקלטו.
        {(isOpenMonth(a) || isOpenMonth(b)) && ' אחד החודשים עדיין פתוח, והסכומים בו עשויים להשתנות.'}
        {(partial.includes(a) || partial.includes(b)) && ' חודש המסומן † הוא עם פירוט אשראי חלקי; הסכומים בו הם כפי שנקלטו.'}</small>
    </div>
    <div className="plan-output" aria-live="polite">
      <span>השינוי הכולל</span>
      <strong>{change(delta)}</strong>
      {leaders.map(row => <div className="insight-line" key={row.name}>{row.name}{change(row.delta)}</div>)}
      {(rest !== 0 || differences.length > leaders.length) && <div className="insight-line">יתר השינוי{change(rest)}</div>}
      {!differences.length && !rest && <span>אין שינוי בסכומי הקטגוריות</span>}
    </div>
  </section>
}

function spendingUncertain(month: RawMonthlyData['months'][number]) {
  return month.spending_partial || !!month.possible_debit_repeats || !Number.isFinite(month.amount)
}

function recorded(amount?: number) {
  return amount == null || !Number.isFinite(amount) ? 'חסר נתון' : money(cents(amount))
}

export function MonthlyHistory({ months }: RawMonthlyData) {
  const [selection, setSelection] = useState('')
  const item = months.find(m => m.month === selection) ?? months.at(-1)
  if (!item) return <p>אין תנועות להצגה בסינון הזה.</p>
  const previous = months.find(m => m.month === previousMonth(item.month))
  return <>
    <section className="plan-pane history-review">
      <div>
        <h2><ChartColumn size={20}/> מבט על החודש</h2>
        <label>חודש עסקה<select value={item.month} onChange={e => setSelection(e.target.value)}>
          {months.map(m => <option key={m.month} value={m.month}>{formatMonthLabel(m.month)}</option>)}
        </select></label>
        <div className="insight-line">הוצאות שנקלטו{recorded(item.amount)}</div>
        <div className="insight-line">הכנסות שנקלטו{recorded(item.income)}</div>
        {!!item.possible_salary_repeats && <p role="status">יש חשש לכפל משכורות. ההכנסות מוצגות כפי שנקלטו.</p>}
        {!!item.possible_debit_repeats && <p role="status">יש חשש לכפל חיובים. ההוצאות מוצגות כפי שנקלטו.</p>}
        {item.spending_partial && <p role="status">פירוט האשראי חלקי. אי אפשר לחשב את ההפרש.</p>}
        {isOpenMonth(item.month) ? <p>החודש טרם הסתיים.</p> :
            previous && !spendingUncertain(item) && !spendingUncertain(previous) && <div className="insight-line">שינוי בהוצאות מול החודש הקודם{change(cents(item.amount) - cents(previous.amount))}</div>}
      </div>
      <HistoryPlot months={months} selected={item.month} onSelect={setSelection}/>
    </section>
    <section className="history-list">
      <h2>הכנסות והוצאות לפי חודש עסקה</h2>
      {[...months].reverse().map(m => <button key={m.month} onClick={() => setSelection(m.month)} aria-pressed={item.month === m.month}>
        <strong>{formatMonthLabel(m.month)}</strong>
        <span>הוצאות {recorded(m.amount)}</span>
        <span>הכנסות {recorded(m.income)}</span>
        <span>{m.spending_partial ? 'פירוט חלקי' : m.possible_salary_repeats || m.possible_debit_repeats ? 'חשש לכפל' : isOpenMonth(m.month) ? 'חודש פתוח' : m.income == null || !Number.isFinite(m.income) || !Number.isFinite(m.amount) ? 'אין נתון נטו' : <>נטו {money(cents(m.income) - cents(m.amount))}</>}</span>
      </button>)}
    </section>
  </>
}
