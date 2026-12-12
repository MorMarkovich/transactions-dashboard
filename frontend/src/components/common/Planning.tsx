import { useEffect, useState } from 'react'
import { Calculator, ChartNoAxesCombined } from 'lucide-react'
import { transactionsApi } from '../../services/api'
import type { MonthOverviewData, SavingsGoal } from '../../services/types'
import { formatCurrency } from '../../utils/formatting'
import { formatMonthLabel } from '../../utils/monthComparison'
import { useDashboardFilterSelection } from '../../context/FilterContext'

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

export function MonthPlan({sessionId,goals}:{sessionId:string;goals:{category:string;limit:number}[]}) {
  const {owner,category,subcategories}=useDashboardFilterSelection()
  const [period,setPeriod]=useState('')
  const [state,setState]=useState<{key:string;months:string[];overview:MonthOverviewData|null}>()
  const key=JSON.stringify([sessionId,owner,category,subcategories,period])
  useEffect(()=>{
    if(!transactionsApi.getMonthlyChartV2) return
    const controller=new AbortController()
    const {signal}=controller
    async function load(){
      const sid=owner||category||subcategories.length ? await transactionsApi.scopeSession(sessionId,owner,signal,category,subcategories) : sessionId
      const data=await transactionsApi.getMonthlyChartV2(sid,'billing',signal)
      const months=data.months.map(m=>m.month).reverse()
      const preferred=period||sessionStorage.getItem('dash-month')||''
      const selection=months.includes(preferred)?preferred:months[0]
      const overview=selection?await transactionsApi.getMonthOverview(sid,selection,'billing',signal):null
      if(!signal.aborted) setState({key,months,overview})
    }
    load().catch(()=>{ if(!signal.aborted) setState({key,months:[],overview:null}) })
    return ()=>controller.abort()
  },[key,sessionId,owner,category,subcategories,period])
  if(!state || state.key!==key) return <p>טוענים את החודש…</p>
  const {overview}=state
  if(!overview) return <p>אין סיכום זמין לתכנון חודשי.</p>
  const partial=overview.spending_partial || overview.breakdown?.possible_debit_repeats
  const lines=goals.map(g=>({...g,amount:Math.round(100*(overview.categories.find(v=>v.name===g.category)?.expenses??0)),cap:Math.round(100*g.limit)}))
  const spent=lines.reduce((s,i)=>s+i.amount,0)
  const limit=lines.reduce((s,i)=>s+i.cap,0)
  return <section className="plan-pane">
    <div>
      <h2><ChartNoAxesCombined size={22}/> בדיקת תקציב לחודש</h2>
      <label>חודש חיוב<select value={overview.month} onChange={e=>setPeriod(e.target.value)}>{state.months.map(m=><option key={m} value={m}>{formatMonthLabel(m)}</option>)}</select></label>
      <small>בהדמיה, היעדים השמורים משמשים כתקרה לחודש אחד. החישוב למטה נשאר לכל התקופה. ההדמיה מתייחסת לסינון הפעיל.</small>
      {partial ? <p role="status">ההוצאות דורשות בדיקה. יתרת התקציב לא מוצגת.</p> : <div>{limit ? (spent>limit?'חריגה בקטגוריות שתוקצבו':'נותר בקטגוריות שתוקצבו') : 'הוצאות בחודש'} <strong>{money(limit?Math.abs(limit-spent):Math.round(100*overview.total_expenses))}</strong></div>}
    </div>
    <div className="plan-output">
      {lines.length ? lines.map(i=><div key={i.category} className="limit-row"><div>{i.category} <span>{money(i.amount)} מתוך {money(i.cap)}</span></div>
        {!partial && <progress max={Math.max(1,i.cap)} value={Math.max(0,Math.min(i.amount,i.cap))} className={i.amount>i.cap?'exceeded':''}/>}</div>) :
        <><h3>הוצאות מובילות החודש</h3>{[...overview.categories].filter(i=>i.expenses>0).sort((a,b)=>b.expenses-a.expenses).slice(0,4).map(i=><div key={i.name} className="limit-row"><div>{i.name}{money(Math.round(100*i.expenses))}</div></div>)}<small>הוסיפו יעד למטה כדי לבדוק את ההוצאה מול התקרה.</small></>}
    </div>
  </section>
}
