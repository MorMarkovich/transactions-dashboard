import { useId, useState, type CSSProperties } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { RawMonthlyData } from '../../services/types'
import { formatCurrency } from '../../utils/formatting'
import { formatMonthLabel, isOpenMonth } from '../../utils/monthComparison'
import HistoryPlot from './HistoryPlot'
import './MonthlyActivity.css'

interface Props {
  months: RawMonthlyData['months']
  selectedMonth: string | null
  onSelect: (month: string) => void
  onCompare?: () => void
  loading?: boolean
}

const axisFormat = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 })
const known = (n?: number): n is number => typeof n === 'number' && Number.isFinite(n)
const money = (n?: number) => known(n) ? formatCurrency(n) : 'ללא נתון'

function bound(max: number) {
  if (!max) return 0
  const step = 10 ** Math.floor(Math.log10(max)) / 2
  return Math.ceil(max / step) * step
}

function Bar({ value, kind, warning, range }: {
  value?: number
  kind: 'expense' | 'income'
  warning: boolean
  range: number
}) {
  const missing = !known(value)
  const empty = missing || value === 0
  return <span>
    <i className={`finance-${kind}-marker`}
      data-warning={warning || undefined}
      data-direction={empty ? 'empty' : value < 0 ? 'negative' : 'positive'}
      style={empty ? undefined : { height: `${Math.abs(value) / range * 100}%` }}>
      {empty ? missing ? '?' : '0' : null}
    </i>
  </span>
}

export default function MonthlyActivity({ months, selectedMonth, onSelect, onCompare, loading }: Props) {
  const title = useId()
  const [trend, setTrend] = useState(false)
  const index = months.findIndex(item => item.month === selectedMonth)
  const start = index < 0 ? Math.max(0, months.length - 6) : Math.min(Math.max(0, index - 4), Math.max(0, months.length - 6))
  const visible = months.slice(start, start + 6)
  const values = visible.flatMap(month => [month.amount, month.income]).filter(known)
  const upper = bound(Math.max(0, ...values))
  const lower = bound(-Math.min(0, ...values))
  const range = (upper + lower) || 1
  const baseline = lower / range * 100
  const ticks = upper && lower ? [upper, -lower] : upper ? [upper, upper / 2, 0] : lower ? [0, -lower / 2, -lower] : [0]
  const partial = visible.some(item => item.spending_partial)
  const debits = visible.some(item => item.possible_debit_repeats)
  const salary = visible.some(item => item.possible_salary_repeats)
  return (
    <section className="finance-activity monthly-activity" aria-labelledby={title} aria-busy={!visible.length && !!loading}>
      <div className="desk-title">
        <h2 id={title}>הכנסות מול הוצאות</h2>
        {!!visible.length && <button type="button" className="finance-text-action" onClick={() => setTrend(!trend)}>
          {trend ? 'עמודות' : 'מגמה'}
        </button>}
      </div>
      {!visible.length ? <p className="finance-muted">{loading ? 'טוענים את נתוני החודשים…' : 'אין פעילות חודשית בסינון שנבחר.'}</p> :
        trend ? <HistoryPlot months={months} selected={selectedMonth} onSelect={onSelect}/> : <>
          <div className="finance-chart-key">
            <span><i className="finance-income-marker" aria-hidden="true" /> הכנסות</span>
            <span><i className="finance-expense-marker" aria-hidden="true" /> הוצאות</span>
            {onCompare && <button type="button" className="finance-text-action" onClick={onCompare}>
              השוואת חודשים <ArrowLeft size={16} aria-hidden="true" />
            </button>}
          </div>
          <div className="finance-chart">
            <div className="finance-axis" aria-hidden="true">
              {ticks.map(tick => <span key={tick}>{axisFormat.format(tick)}</span>)}
            </div>
            <div className="finance-plot" role="group" aria-label="בחירת חודש בתרשים"
              style={{ '--plot-months': visible.length, '--baseline': `${baseline}%` } as CSSProperties}>
              {visible.map(item => {
                const open = isOpenMonth(item.month)
                const description = [
                  formatMonthLabel(item.month),
                  open && 'חודש פתוח או עתידי',
                  `${item.spending_partial ? 'הוצאות חלקיות' : 'הוצאות'} ${money(item.amount)}`,
                  item.possible_debit_repeats && 'חשש לכפל חיובים',
                  `הכנסות ${money(item.income)}`,
                  item.possible_salary_repeats && 'חשש לכפל משכורות',
                ].filter(Boolean).join(', ')
                return (
                  <button type="button" key={item.month} aria-pressed={item.month === selectedMonth}
                    onClick={() => onSelect(item.month)} aria-label={description} title={description}>
                    <div className="finance-bar-pair" aria-hidden="true">
                      <Bar kind="expense" value={item.amount} range={range} warning={Boolean(item.spending_partial || item.possible_debit_repeats)} />
                      <Bar kind="income" value={item.income} range={range} warning={Boolean(item.possible_salary_repeats)} />
                    </div>
                    <span aria-hidden="true">{item.month.slice(0, 2)}/{item.month.slice(-2)}{open && <sup>*</sup>}</span>
                  </button>
                )
              })}
            </div>
          </div>
          {(partial || debits || salary) && <p className="finance-muted finance-chart-note">
            עמודות מפוספסות מציגות סכומים שטרם אומתו.
            {partial && ' הוצאות חלקיות כוללות רק את מה שנספר עד כה.'}
            {debits && ' יש חשש לכפל חיובים.'}
            {salary && ' יש חשש לכפל משכורות.'}
          </p>}
          {values.length !== visible.length * 2 && <p className="finance-muted finance-chart-note">סימן שאלה מציין נתון חסר.</p>}
          {visible.some(item => isOpenMonth(item.month)) && <p className="finance-muted finance-chart-note">* חודש פתוח או עתידי</p>}
        </>}
    </section>
  )
}
