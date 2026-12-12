import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowDownLeft, ArrowUpRight, CreditCard, ChevronLeft, ChevronRight, FileText } from 'lucide-react'
import PageHeader from '../components/common/PageHeader'
import OwnerSwitch from '../components/common/OwnerSwitch'
import { useDashboardFilters } from '../context/FilterContext'
import { transactionsApi } from '../services/api'
import type { CardCycle, CardStatements } from '../services/types'
import { formatCurrency, formatDate } from '../utils/formatting'
import { formatMonthLabel } from '../utils/monthComparison'

const money = (cents: number) => <bdi dir="ltr">{formatCurrency(cents / 100)}</bdi>
const label = (cycle: CardCycle) => cycle.card
  ? 'כרטיס ' + cycle.card + (cycle.last_four ? ' · •••• ' + cycle.last_four : '')
  : 'ללא מזהה כרטיס'
const period = (date: string) => date.slice(5, 7) + '/' + date.slice(0, 4)

function CompareAmount({ net }: { net: number }) {
  const [value, setValue] = useState('')
  const clean = value.trim().replace(/,/g, '')
  const amount = /^-?\d{1,10}(\.\d{1,2})?$/.test(clean) && /^-?(?:\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(value.trim())
    ? Math.round(Number(clean) * 100) : null
  return (
    <div className="statement-check">
      <label htmlFor="statement-total"><FileText size={17} /> סכום החיוב בדוח המקורי</label>
      <input id="statement-total" inputMode="decimal" dir="ltr" placeholder="0.00" value={value}
        onChange={event => setValue(event.target.value)} />
      <p role="status">{!value ? 'להשוואה בלבד. הסכום לא נשמר.' : amount === null ? 'יש להזין סכום עם עד שתי ספרות אחרי הנקודה.'
        : amount === net ? 'הסכומים זהים. העסקאות עצמן טרם אומתו.' :
          <>בפנקס {money(Math.abs(net - amount))} {net > amount ? 'יותר' : 'פחות'} מבדוח.</>}</p>
    </div>
  )
}

function Statement({ cycle }: { cycle: CardCycle }) {
  const net = cycle.charges_cents - cycle.credits_cents
  return (
    <>
      <div className="statement-grid">
        <section className="credit-face">
          <div><strong>{cycle.issuer}</strong><CreditCard aria-hidden="true" /></div>
          <div>{cycle.owner || 'ללא בעלים'} · {label(cycle)}</div>
          <h2>חיוב נטו לפי הפירוט שנקלט</h2>
          <strong>{money(net)}</strong>
          <span>{cycle.rows.length} תנועות · מועד חיוב {formatDate(cycle.billing_date)}</span>
        </section>
        <section className="math-panel">
          <h2>מה נכלל בחיוב?</h2>
          <div><span>חיובים</span>{money(cycle.charges_cents)}</div>
          <div><span>פחות זיכויים</span>{money(cycle.credits_cents)}</div>
          {net !== cycle.spending_cents && <div><span>נטו מחוץ לחישוב ההוצאות</span>{money(net - cycle.spending_cents)}</div>}
          <div className="math-total"><strong>נכלל בהוצאות בפנקס</strong>{money(cycle.spending_cents)}</div>
          <CompareAmount net={net} />
        </section>
      </div>
      {!cycle.card && <p className="statement-note">הפירוט מקובץ לפי בעלים, חברה ומועד חיוב. ייתכן שהוא כולל כמה כרטיסים. אפשר להשוות רק לדוח שמכסה את אותה קבוצה.</p>}
      <section className="statement-rows">
        <h2>פירוט התנועות</h2>
        {cycle.rows.map((row, i) => (
          <div key={i} className={row.amount_cents > 0 ? 'is-credit' : ''}>
            <i>{row.amount_cents > 0 ? <ArrowDownLeft size={18}/> : <ArrowUpRight size={18}/>}</i>
            <div><strong>{row.merchant}</strong>
              <small>{row.day && formatDate(row.day)} · {row.category}{!row.included && ' · מחוץ להוצאות'}</small>
            </div>
            <span>{row.amount_cents > 0 && 'זיכוי '}{money(Math.abs(row.amount_cents))}</span>
          </div>
        ))}
      </section>
    </>
  )
}

function Statements({ data }: { data: CardStatements }) {
  const { owner, category, subcategories } = useDashboardFilters()
  const selected = owner === 'joint' ? 'משותף' : owner
  const cycles = data.cycles.filter(c => !selected || c.owner === selected)
  const months = [...new Set(cycles.map(c => period(c.billing_date)))]
  const [chosen, setChosen] = useState(() => sessionStorage.getItem('dash-month') || '')
  const month = months.includes(chosen) ? chosen : months[0]
  const index = months.indexOf(month)
  const [selection, setSelection] = useState('')
  const monthCycles = cycles.filter(c => period(c.billing_date) === month)
  const key = (c: CardCycle) => JSON.stringify([c.owner, c.issuer, c.card, c.billing_date])
  const cycle = monthCycles.find(c => key(c) === selection) || monthCycles[0]
  const changeMonth = (next: string) => {
    setChosen(next)
    const match = cycle?.card && cycles.find(c => c.card === cycle.card && period(c.billing_date) === next)
    setSelection(match ? key(match) : '')
  }
  return (
    <div className="cards-page" dir="rtl">
      <PageHeader title="כרטיסי אשראי" icon={CreditCard} actions={month &&
        <div className="finance-period card-period">
          <button type="button" aria-label="חודש חיוב קודם" disabled={index === months.length - 1} onClick={() => changeMonth(months[index + 1])}><ChevronRight size={18}/></button>
          <select aria-label="חודש חיוב" value={month} onChange={event => changeMonth(event.target.value)}>
            {months.map(m => <option key={m} value={m}>{formatMonthLabel(m)}</option>)}
          </select>
          <button type="button" aria-label="חודש חיוב הבא" disabled={index === 0} onClick={() => changeMonth(months[index - 1])}><ChevronLeft size={18}/></button>
        </div>} />
      <OwnerSwitch owners={data.cycles.map(c => c.owner)} />
      {(category || subcategories.length > 0) && <p>מסך האשראי מציג את כל הקטגוריות כדי לשמור על סכום המחזור.</p>}
      {(data.skipped > 0 || data.pending > 0) && <p>מחוץ לתצוגה לכל הבעלים · {data.pending} ממתינות לאישור · {data.skipped} ללא תאריך חיוב או סכום תקין בשקלים</p>}
      {cycle ? <>
        {monthCycles.length > 1 && <div className="cycle-list" role="group" aria-label="כרטיס ומועד חיוב">
          {monthCycles.map(c => <button type="button" key={key(c)} aria-pressed={c === cycle} onClick={() => setSelection(key(c))}>
            {c.owner || 'ללא בעלים'} · {c.issuer} · {label(c)} · {formatDate(c.billing_date)}
          </button>)}
        </div>}
        <Statement key={key(cycle)} cycle={cycle}/>
      </> : <p role="status">אין פירוט אשראי לבעלים שנבחרו. אפשר לחזור לכל הבעלים.</p>}
    </div>
  )
}

export default function Cards() {
  const [params] = useSearchParams()
  const id = params.get('session_id')
  const [response, setResponse] = useState<{ id: string; data: CardStatements | null }>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    transactionsApi.getCardStatements(id, controller.signal)
      .then(data => { if (!controller.signal.aborted) setResponse({ id, data }) })
      .catch(() => { if (!controller.signal.aborted) setResponse({ id, data: null }) })
    return () => controller.abort()
  }, [id, retry])
  if (!id) return <p>כדי לצפות באשראי יש לטעון נתונים.</p>
  if (response?.id !== id) return <p role="status">טוענים את פירוט האשראי…</p>
  if (!response.data) return <p role="alert">טעינת הפירוט נכשלה. <button type="button" onClick={() => { setResponse(undefined); setRetry(retry + 1) }}>נסו שוב</button></p>
  return <Statements key={id} data={response.data} />
}
