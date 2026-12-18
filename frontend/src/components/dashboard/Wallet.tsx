import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, Wifi, WalletCards } from 'lucide-react'
import { transactionsApi } from '../../services/api'
import type { CardCycle, CardStatements } from '../../services/types'
import { formatCurrency, formatDate } from '../../utils/formatting'

export function cardKey(c: CardCycle) {
  // last_four is part of the identity: since the per-suffix statement split,
  // one owner/issuer/billing cycle can yield several groups that all carry
  // card=null and differ only by suffix (e.g. Shelly's 9688 vs 7934 groups).
  // Without it those groups share a key — duplicate pills, and selection by
  // key always resolves to the first group.
  return JSON.stringify([c.owner, c.issuer, c.card, c.last_four, c.billing_date])
}

// The line pattern is static. One SVG path avoids rebuilding dozens of DOM
// nodes per card (both the desktop face and each mobile thumbnail).
const cardLines = [
  ...Array.from({ length: 54 }, (_, i) => `M ${-66+i*4} 258 C ${55+i*2} ${124+i*2}, ${-50+i*4} ${65+i*1.9}, ${143+i*2} -22`),
  ...Array.from({ length: 36 }, (_, i) => `M -10 ${78+i*4} Q ${48+i*1.5} ${214+i*1.1} ${270+i*4} 242`),
].join(' ')
const thumbnailLines = Array.from({ length: 33 }, (_, i) => `M${-35+i*2} 150 C ${66+i*3} 84 ${-69+i*2} 44 ${65+i*3} -22`).join(' ')

export function BankCard({ cycle }: {cycle: CardCycle}) {
  return <div className={'wallet-plastic credit-face' + (cycle.card && cycle.card % 2 === 0 ? ' blue' : '')}>
    <svg viewBox="0 0 400 230" preserveAspectRatio="none" aria-hidden="true">
      <path d={cardLines} />
    </svg>
    <div className="plastic-top"><b>{cycle.issuer}</b><Wifi size={23}/></div>
    <div className="plastic-mid"><span aria-hidden="true" className="chip-metal"/><bdi dir="ltr">{cycle.last_four ? '••••  '+cycle.last_four : cycle.card ? 'כרטיס '+cycle.card : 'ללא מזהה כרטיס'}</bdi></div>
    <div className="plastic-bottom"><span>{cycle.owner || 'ללא בעלים'}</span><span>{formatDate(cycle.billing_date)}</span></div>
  </div>
}

interface WalletProps {
  sessionId: string
  month: string | null
  scopeLoading?: boolean
  owner: string | null
  onOpen: (cycle?: CardCycle) => void
}
export default function Wallet({sessionId,month,owner,onOpen,scopeLoading}:WalletProps) {
  const [data, setData] = useState<CardStatements | null>()
  const [selected, setSelected] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    transactionsApi.getCardStatements(sessionId, ctrl.signal).then(value => {
      if (ctrl.signal.aborted) return
      setData(value)
    }).catch(() => { if (!ctrl.signal.aborted) setData(null) })
    return () => ctrl.abort()
  }, [sessionId, retry])
  const cycles = useMemo(() => {
    if (!data || !month || scopeLoading) return []
    const person = owner === 'joint' ? 'משותף' : owner
    return data.cycles.filter(c => (!person || c.owner === person)
      && c.billing_date.slice(5, 7) + '/' + c.billing_date.slice(0, 4) === month)
  }, [data, month, owner, scopeLoading])
  const loading = scopeLoading || data === undefined
  const active = cycles.find(c=>cardKey(c)===selected) || cycles[0]
  const index = cycles.indexOf(active)
  const turn=(n:number)=>setSelected(cardKey(cycles[(index+n+cycles.length)%cycles.length]))
  return <section className="wallet-pane" aria-busy={loading}>
    <div className="desk-title"><h2>כרטיסי האשראי</h2><button type="button" disabled={scopeLoading} onClick={()=>onOpen(active)}>פירוט אשראי <ArrowLeft size={16}/></button></div>
    {active && <div className="wallet-strip" key={JSON.stringify([month,owner])} aria-label="מחזורי חיוב">
      {cycles.map(c=><button key={cardKey(c)} className={'wallet-mini'+(c.card && c.card%2===0?' blue':'')} onClick={()=>onOpen(c)}>
        <svg viewBox="0 0 120 120" aria-hidden="true"><path d={thumbnailLines}/></svg>
        <span>{c.issuer} · {c.owner||'ללא בעלים'} <bdi dir="ltr">{c.last_four?'•• '+c.last_four:c.card?'#'+c.card:'ללא מזהה'}</bdi></span>
        <strong><bdi dir="ltr">{formatCurrency((c.charges_cents-c.credits_cents)/100)}</bdi></strong>
        <span>חיוב נטו · {formatDate(c.billing_date)}</span>
      </button>)}
    </div>}
    {active ? <>
      <button className="plastic-open" type="button" aria-label="פתיחת מחזור החיוב" onClick={()=>onOpen(active)}><BankCard cycle={active}/></button>
      <div className="wallet-summary">
        <div><small>חיוב נטו · {active.rows.length} תנועות</small>
        <strong><bdi dir="ltr">{formatCurrency((active.charges_cents-active.credits_cents)/100)}</bdi></strong></div>
        {cycles.length>1 && <div className="wallet-pager"><button aria-label="מחזור קודם ברשימה" onClick={()=>turn(-1)}><ChevronRight size={17}/></button>
          <bdi dir="ltr">{index+1} / {cycles.length}</bdi>
          <button aria-label="מחזור הבא ברשימה" onClick={()=>turn(1)}><ChevronLeft size={17}/></button></div>}
      </div>
      <div className="wallet-figures">
        <span>חיובים <bdi dir="ltr">{formatCurrency(active.charges_cents/100)}</bdi></span>
        <span>זיכויים <bdi dir="ltr">{formatCurrency(active.credits_cents/100)}</bdi></span>
      </div>
      {!active.card && !active.last_four && <small>לקבוצה הזו אין מזהה כרטיס. ייתכן שהיא כוללת כמה כרטיסים.</small>}
    </> : <div className="wallet-blank">
      <WalletCards size={38}/>
      {loading ? 'טוענים מחזורים…' : data === null ? <>
        <span role="alert">פירוט האשראי אינו זמין</span>
        <button type="button" className="finance-action" onClick={() => { setData(undefined); setRetry(n => n + 1) }}>
          טעינה חוזרת של האשראי
        </button>
      </> : 'אין מחזורי חיוב לבחירה הזו'}
    </div>}
  </section>
}
