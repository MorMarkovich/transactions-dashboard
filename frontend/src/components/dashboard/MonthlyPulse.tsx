import MonthlyActivity from './MonthlyActivity'
import SettlementNotice from './SettlementNotice'
import Wallet from './Wallet'
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, Bookmark, ChevronDown, Trash2, Landmark } from 'lucide-react'
import type { MonthOverviewData, RawMonthlyData, CardCycle } from '../../services/types'
import { transactionsApi } from '../../services/api'
import { previousMonth, spendingChange, categoryChanges, formatMonthLabel, isOpenMonth, validOverview } from '../../utils/monthComparison'
import { formatCurrency } from '../../utils/formatting'
import SpendingPace from './SpendingPace'

interface View {
  name: string
  category: string
  subcategories: string[]
  owner: string | null
  dateType: 'billing' | 'transaction'
}

interface Props {
  userId: string
  sessionId: string
  scopedSessionId?: string | null
  month: string | null
  overview: MonthOverviewData | null
  loading: boolean
  dateType: View['dateType']
  owner: View['owner']
  category: string
  subcategories: string[]
  refreshKey: number
  calendarDay?: string
  onApplyView: (view: View) => void
  onCategory: (name: string, month: string) => void
  months?: RawMonthlyData['months']
  onCompare?: () => void
  onSelect?: (month: string) => void
  onCards?: (cycle?: CardCycle) => void
  onTransactions: () => void
}

function readViews(key: string): View[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) || '[]')
    if (!Array.isArray(stored)) return []
    return stored.filter((value): value is View =>
      value && typeof value.name === 'string' && typeof value.category === 'string'
      && Array.isArray(value.subcategories) && value.subcategories.every((name: unknown) => typeof name === 'string')
      && (value.owner === null || typeof value.owner === 'string')
      && (value.dateType === 'billing' || value.dateType === 'transaction'),
    ).slice(0, 8)
  } catch {
    return []
  }
}

function SavedViews({ userId, category, subcategories, owner, dateType, onApplyView }: Props) {
  const key = `dashboard-views:${userId}`
  const [views, setViews] = useState(() => readViews(key))
  const [name, setName] = useState('')
  const [message, setMessage] = useState('')

  const persist = (next: View[]) => {
    try {
      localStorage.setItem(key, JSON.stringify(next))
      setViews(next)
      setMessage('התצוגות עודכנו בדפדפן הזה')
    } catch {
      setMessage('לא ניתן לשמור בדפדפן הזה')
    }
  }

  const saveView = (event: FormEvent) => {
    event.preventDefault()
    const title = name.trim()
    if (!title) return
    persist([...views.filter(view => view.name !== title), {
      name: title, category, subcategories: [...subcategories], owner, dateType,
    }].slice(-8))
    setName('')
  }

  return (
    <details className="finance-saved">
      <summary><Bookmark size={17} aria-hidden="true" /> תצוגות שמורות <ChevronDown size={16} aria-hidden="true" /></summary>
      <div className="finance-saved-body">
        <p>שמרו את הסינון הנוכחי לשימוש חוזר בדפדפן הזה.</p>
        <form onSubmit={saveView}>
          <input aria-label="שם התצוגה" maxLength={40} value={name} onChange={event => setName(event.target.value)} placeholder="שם לתצוגה" />
          <button type="submit" className="finance-action" disabled={!name.trim()}>שמור תצוגה</button>
        </form>
        <div className="finance-saved-list">{views.map(view => (
          <div key={view.name}>
            <button type="button" onClick={() => onApplyView(view)}>{view.name}</button>
            <button type="button" aria-label={`מחק תצוגה ${view.name}`} onClick={() => persist(views.filter(item => item !== view))}>
              <Trash2 size={15} aria-hidden="true" />
            </button>
          </div>
        ))}</div>
        {message && <p role="status">{message}</p>}
      </div>
    </details>
  )
}

interface ComparisonResult {
  key: string
  data: MonthOverviewData | null
}

export default function MonthlyPulse(props: Props) {
  const { sessionId, scopedSessionId, month, overview, dateType, owner, category, subcategories, refreshKey } = props
  const waiting = scopedSessionId === null
  const loading = waiting || props.loading
  const months = waiting ? [] : props.months
  const priorMonth = month ? previousMonth(month) : null
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<ComparisonResult | null>(null)
  const [expandedFor, setExpandedFor] = useState<string | null>(null)
  const comparisonKey = JSON.stringify([props.userId, sessionId, scopedSessionId, priorMonth, dateType, owner, category, subcategories, refreshKey, props.calendarDay, retry])

  const current = !loading && validOverview(overview, month) ? overview : null
  const selectedItem = months?.find(item => item.month === month)
  const priorItem = months?.find(item => item.month === priorMonth)
  // Both totals are already available in the scoped series before the monthly
  // breakdown arrives. Never infer a balance, transaction count or breakdown.
  const preview = loading && Number.isFinite(selectedItem?.amount) && Number.isFinite(selectedItem?.income)
    ? selectedItem : null
  const repeatedDebits = Boolean(current?.breakdown?.possible_debit_repeats || selectedItem?.possible_debit_repeats)
  const currentPartial = repeatedDebits || selectedItem?.spending_partial === true || current?.spending_partial === true || (current?.settlements?.unresolved_cents ?? 0) > 0
  // Partiality that comes only from unmatched bank settlements: the recorded
  // income and expenses are complete, so the net is shown with a caveat tag
  // instead of being withheld. Suspected duplicate debits/salaries stay hard
  // blocks — those totals may be double-counted.
  const partialOnly = currentPartial && !repeatedDebits
  const canCompare = !waiting && !!priorMonth && !currentPartial && !priorItem?.spending_partial
    && !priorItem?.possible_debit_repeats && (!months || !!priorItem)

  useEffect(() => {
    if (!canCompare || !priorMonth) return
    const controller = new AbortController()
    const load = async () => {
      try {
        const sid = scopedSessionId ?? await transactionsApi.scopeSession(sessionId, owner, controller.signal, category, subcategories)
        if (controller.signal.aborted) return
        const data = await transactionsApi.getMonthOverview(sid, priorMonth, dateType, controller.signal)
        if (!controller.signal.aborted) setResult({ key: comparisonKey, data })
      } catch {
        if (!controller.signal.aborted) setResult({ key: comparisonKey, data: null })
      }
    }
    void load()
    return () => controller.abort()
  }, [canCompare, category, comparisonKey, dateType, owner, priorMonth, scopedSessionId, sessionId, subcategories])

  const comparison = canCompare && result?.key === comparisonKey ? result : null
  const comparisonLoading = canCompare && !comparison
  const previous = validOverview(comparison?.data, priorMonth) ? comparison.data : null
  const hasPrevious = previous && (previous.transaction_count > 0 || previous.total_income > 0)
  const priorPartial = Boolean(previous?.breakdown?.possible_debit_repeats || priorItem?.possible_debit_repeats || priorItem?.spending_partial)
    || previous?.spending_partial === true || (previous?.settlements?.unresolved_cents ?? 0) > 0
  const comparisonPartial = currentPartial || priorPartial
  const change = current && hasPrevious && !comparisonPartial ? spendingChange(current.total_expenses, previous.total_expenses) : null
  const changes = current && hasPrevious && !comparisonPartial ? categoryChanges(current, previous) : []
  const net = current ? spendingChange(current.total_income, current.total_expenses).amount : 0
  const repeatedPay = Boolean(current?.breakdown?.possible_salary_repeats || selectedItem?.possible_salary_repeats)
  const incomeUsed = current && !repeatedPay && !currentPartial && current.total_income > 0 ? current.total_expenses / current.total_income : null
  const shownChanges = expandedFor === comparisonKey ? changes : changes.slice(0, 3)
  const currentIsOpen = month ? isOpenMonth(month) : false
  const pace = current?.cumulative_expenses
  const previousPace = hasPrevious ? previous.cumulative_expenses ?? null : null
  const hasPace = Boolean(!comparisonPartial && pace?.length && current
    && (current.transaction_count > 0 || (current.total_income > 0 && previousPace?.some(amount => amount > 0))))
  const elapsedExpenses = pace ? (pace.at(-1) ?? 0) : null
  const futureExpenses = currentIsOpen && current && !currentPartial && elapsedExpenses !== null
    ? spendingChange(current.total_expenses, elapsedExpenses).amount : 0
  const displayAmount = (amount: number | undefined, signed = false) => (
    amount !== undefined ? <bdi dir="ltr">{formatCurrency(amount, signed)}</bdi> : loading ? 'טוען...' : '—'
  )

  const periodComparison = (
    <div className="finance-period-comparison">
      {!loading && (!month || !current) ? <p className="finance-muted">נתוני החודש אינם זמינים.</p>
            : comparisonPartial ? <p className="finance-muted">ההשוואה לא מוצגת כי אחד מסיכומי ההוצאות דורש בדיקה.</p>
            : loading || comparisonLoading ? <p className="finance-muted">טוען השוואה…</p>
              : comparison && !previous ? (
                <div className="finance-retry"><p>ההשוואה אינה זמינה כרגע</p><button type="button" className="finance-action" onClick={() => setRetry(value => value + 1)}>נסו שוב</button></div>
              ) : !change ? <p className="finance-muted">אין עסקאות בחודש הקודם להשוואה</p>
                : (
                  <>
                    <div className="finance-delta">
                      <strong className={change.amount > 0 ? 'amount-negative' : change.amount < 0 ? 'amount-positive' : undefined}>
                        <bdi dir="ltr">{formatCurrency(change.amount, true)}</bdi>
                      </strong>
                      <span>{change.amount === 0 ? 'ללא שינוי בהוצאות' : change.amount > 0 ? 'עלייה בהוצאות' : 'ירידה בהוצאות'}</span>
                      {change.percent !== null && change.amount !== 0 && <bdi dir="ltr" className="finance-percent">{Math.abs(change.percent).toLocaleString('he-IL', { maximumFractionDigits: 1 })}%</bdi>}
                    </div>
                    {currentIsOpen && <p className="finance-muted">כולל את כל העסקאות שנקלטו לכל חודש, לפי התאריכים שלהן.</p>}
                    {month && shownChanges.length > 0 && <ul className="finance-movers">
                      {shownChanges.map(item => (
                        <li key={item.name}><button type="button" onClick={() => props.onCategory(item.name, item.now !== 0 ? month : priorMonth ?? month)}>
                          <span>{item.name}</span>
                          <bdi dir="ltr" className={item.amount > 0 ? 'amount-negative' : 'amount-positive'}>{formatCurrency(item.amount, true)}</bdi>
                          <ArrowLeft size={14} aria-hidden="true" />
                        </button></li>
                      ))}
                    </ul>}
                    {changes.length > 3 && <button type="button" className="finance-text-action" aria-expanded={expandedFor === comparisonKey} onClick={() => setExpandedFor(expandedFor === comparisonKey ? null : comparisonKey)}>
                      {expandedFor === comparisonKey ? 'הצגת פחות שינויים' : 'כל השינויים המובילים'} <ChevronDown size={15} aria-hidden="true" />
                    </button>}
                  </>
                )}
    </div>
  )

  return (
    <section className="finance-overview" aria-label="תמונת מצב חודשית">
      <div className="finance-overview-grid">
        <section className="statement-hero" aria-busy={loading}>
          <div className="summary-numbers">
          <div className="finance-balance-hero">
            <div className="finance-balance-top">
              <div>
                <h2>הוצאות החודש</h2>
                {currentIsOpen && <span className="finance-period-status">{futureExpenses > 0 ? 'כולל חיובים עתידיים' : pace?.length === 0 ? 'חודש עתידי' : 'חודש פתוח'}</span>}
              </div>

            </div>
            <div className="finance-spending">
              <strong className="finance-main-amount">{displayAmount(current?.total_expenses ?? preview?.amount)}</strong>
              <span>{current ? `${current.transaction_count.toLocaleString('he-IL')} עסקאות הוצאה` : preview ? 'טוענים את פירוט החודש' : loading ? 'מעדכנים את הסיכום' : 'אין נתונים לתצוגה'}</span>
            </div>
          </div>
          <div className="finance-kpis">
            <div className="finance-kpi finance-income">
              <span><ArrowDownLeft size={16} aria-hidden="true" /> הכנסות שנקלטו</span>
              <strong>{displayAmount(current?.total_income ?? preview?.income)}</strong>
            </div>
            <div className="finance-kpi finance-net">
              <span><ArrowUpRight size={16} aria-hidden="true" /> הכנסות פחות הוצאות</span>
              {repeatedPay ? <strong>נדרשת בדיקת שכר</strong> : repeatedDebits ? <strong>נדרשת בדיקת חיובים</strong> : partialOnly ? (
                <span className="finance-net-value">
                  <strong className={net < 0 ? 'amount-negative' : net > 0 ? 'amount-positive' : undefined}>{displayAmount(current ? net : undefined, true)}</strong>
                  <span className="finance-partial-tag">סיכום חלקי</span>
                </span>
              ) : <strong className={net < 0 ? 'amount-negative' : net > 0 ? 'amount-positive' : undefined}>{displayAmount(current ? net : undefined, true)}</strong>}
            </div>
          </div>
          </div>
          {months && props.onSelect && <MonthlyActivity
            months={months.map(item => item.month === month && current ? {
              ...item,
              amount: current.total_expenses,
              income: current.total_income,
              spending_partial: item.spending_partial || current.spending_partial || Boolean(current.settlements?.unresolved_cents),
              possible_debit_repeats: current.breakdown?.possible_debit_repeats || item.possible_debit_repeats,
              possible_salary_repeats: current.breakdown?.possible_salary_repeats || item.possible_salary_repeats,
            } : item)}
            selectedMonth={month} onSelect={props.onSelect} onCompare={props.onCompare} loading={loading} />}
          {futureExpenses > 0 && <p className="pay-warning">
            מתוך הוצאות החודש, <bdi dir="ltr">{formatCurrency(futureExpenses)}</bdi> הן עסקאות שתאריכן בהמשך.
          </p>}
          {repeatedDebits && <p className="pay-warning">נמצאו חיובים דומים בבנק עם ובלי תאריך חיוב. ייתכן שיש כפילות.</p>}
          {repeatedPay && <p className="pay-warning">נמצאו שורות שכר זהות בתאריך ובסכום. ייתכן שההכנסה נספרה פעמיים.</p>}
          {(current?.spending_partial || Boolean(current?.settlements?.unresolved_cents)) && <SettlementNotice
            key={comparisonKey}
            rows={current?.settlement_comparisons}
            unresolved={current?.settlements?.unresolved_cents ?? 0}
            filtered={Boolean(owner || category || subcategories.length)}
            billing={dateType === 'billing'}
          />}
          <details className="audit-details" open={currentPartial || undefined}>
            <summary><Landmark size={19}/><span>חיובים בעו״ש</span>
              {current?.imported_bank_outflow && !category && !subcategories.length ? displayAmount(current.imported_bank_outflow.posted_debits_cents/100) : <span>ללא סיכום</span>}
              <strong>איך חושבו ההוצאות?</strong><ChevronDown size={16}/></summary>
            <section className="math-panel">
          {current?.breakdown ? <>
            <div><span>חיובים שנכללו</span>{displayAmount(current.breakdown.debits_cents / 100)}</div>
            <div><span>פחות זיכויים</span>{displayAmount(current.breakdown.refunds_cents / 100)}</div>
            <div className="math-total"><strong>{repeatedDebits ? 'הוצאות לבדיקה' : currentPartial ? 'הוצאות חלקיות' : 'הוצאות אחרי זיכויים'}</strong>{displayAmount(current.total_expenses)}</div>
          </> : <p className="finance-muted">{loading ? 'טוענים את הפירוט…' : 'אין פירוט חיובים וזיכויים בסינון הזה.'}</p>}
          {current?.imported_bank_outflow && !category && subcategories.length === 0 && (
            <details className="finance-income-share">
              <summary>חיובים שירדו בבנק לפי תאריך התנועה: <bdi dir="ltr">{formatCurrency(current.imported_bank_outflow.posted_debits_cents / 100)}</bdi></summary>
              <p>מתוך נתוני הבנק שנקלטו. הסכום אינו נוסף להוצאות ואינו מעיד על קליטה מלאה של החודש.</p>
              <div><span>חיובי חברות אשראי שזוהו</span><bdi dir="ltr">{formatCurrency(current.imported_bank_outflow.issuer_debits_cents / 100)}</bdi></div>
              <div><span>שאר החיובים בבנק</span><bdi dir="ltr">{formatCurrency(current.imported_bank_outflow.other_debits_cents / 100)}</bdi></div>
            </details>
          )}
          {current && !category && !subcategories.length && <p className="calculation-note">{current.imported_bank_outflow
            ? 'חיוב אשראי שכבר נספר בפירוט לא מתווסף שוב. הסכומים מבוססים על מה שנקלט בפנקס.'
            : 'אין תנועות עו״ש מזוהות בסינון הזה. אין בכך אישור שלא היו חיובים בבנק.'}</p>}
            {incomeUsed !== null && <p aria-label="הוצאות ביחס להכנסות" className="calculation-note">הוצאות ביחס להכנסות · <bdi dir="ltr">{incomeUsed.toLocaleString('he-IL', { style: 'percent', maximumFractionDigits: 1 })}</bdi></p>}
            <button className="finance-text-action" type="button" disabled={waiting || !month} onClick={props.onTransactions}>עסקאות החודש וייצוא <ArrowLeft size={16}/></button>
            </section>
          </details>
        </section>
        {props.onCards && !category && !subcategories.length && dateType === 'billing' && <Wallet key={JSON.stringify([props.userId,sessionId,refreshKey])} scopeLoading={waiting} sessionId={sessionId} owner={owner} month={month} onOpen={props.onCards}/>}
      </div>
      <div className="finance-details">
        <div className="finance-panel finance-comparison" aria-busy={Boolean(comparisonLoading || loading)}>
          {hasPace && pace && month ? (
            <>
              <SpendingPace key={JSON.stringify([month, dateType, owner, category, subcategories, sessionId])} month={month}
                dateType={dateType} current={pace} priorMonth={priorMonth} previous={previousPace} comparisonLoading={comparisonLoading}
                onRetry={comparison && !previous ? () => setRetry(value => value + 1) : undefined} />
              <details className="finance-period-changes">
                <summary>מה השתנה בין סיכומי החודשים? <ChevronDown size={16} aria-hidden="true" /></summary>
                {priorMonth && <p className="finance-muted">לעומת {formatMonthLabel(priorMonth)}</p>}
                {periodComparison}
              </details>
            </>
          ) : (
            <>
              <div className="finance-section-heading"><div>
                <h2>מה השתנה?</h2>
                {priorMonth && <p>לעומת {formatMonthLabel(priorMonth)}</p>}
              </div></div>
              {!comparisonPartial && pace === null && <p className="finance-muted">בחודש הזה יש הוצאות ללא תאריך מתאים להצגה יומית.</p>}
              {!comparisonPartial && pace?.length === 0 && <p className="finance-muted">החודש טרם התחיל.</p>}
              {periodComparison}
            </>
          )}
        </div>
        <SavedViews key={props.userId} {...props} />
      </div>
    </section>
  )
}
