import { useState } from 'react'
import { Calculator } from 'lucide-react'
import type { SavingsGoal } from '../../services/types'
import { formatCurrency } from '../../utils/formatting'

const money = (cents:number) => <bdi dir="ltr">{formatCurrency(cents/100)}</bdi>

export function SavingsPlanner({goals}:{goals:SavingsGoal[]}) {
  const [target,setTarget]=useState('')
  const [duration,setDuration]=useState(12)
  const selected=goals.find(g=>g.id===target) || goals.find(g=>g.target_amount>g.current_amount) || goals[0]
  if(!selected) return null
  const current=Math.round(selected.current_amount*100)
  const goal=Math.round(selected.target_amount*100)
  const left=Math.max(0,goal-current)
  const installment=Math.ceil(left/duration)
  return <section className="plan-pane">
    <div>
      <h2><Calculator size={20}/> כמה לשים בצד בכל חודש?</h2>
      <label>יעד חיסכון<select value={selected.id} onChange={e=>setTarget(e.target.value)}>{goals.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
      <label>פריסה ל־{duration} חודשים<input type="range" dir="ltr" min={1} max={60} value={duration} onChange={e=>setDuration(+e.target.value)}/></label>
      <small>הדמיה ללא ריבית. שינוי הפריסה לא משנה הפקדות או יעדים.</small>
    </div>
    <div className="plan-output" aria-live="polite">
      <span>{left?'הפקדה חודשית מתוכננת':'הגעת ליעד'}</span>
      <strong>{money(installment)}</strong>
      <div className="deposit-chart" aria-hidden="true" dir="ltr">
        {Array.from({length:duration+1},(_,i)=><i key={i} style={{height:(goal?Math.min(100,100*(current+i*installment)/goal):100)+'%'}}/>)}
      </div>
      <span>כבר נחסכו {money(current)} · נותרו {money(left)}</span>
      {left>0 && left%duration!==0 && <small>התשלום האחרון יותאם ליתרה.</small>}
    </div>
  </section>
}
