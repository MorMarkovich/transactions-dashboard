import { useEffect, useState } from 'react'
import { ChartNoAxesCombined } from 'lucide-react'
import { transactionsApi } from '../../services/api'
import type { MonthOverviewData } from '../../services/types'
import { formatCurrency } from '../../utils/formatting'
import { formatMonthLabel } from '../../utils/monthComparison'
import { useDashboardFilterSelection } from '../../context/FilterContext'

const money = (cents:number) => <bdi dir="ltr">{formatCurrency(cents/100)}</bdi>

export function MonthPlan({sessionId,goals}:{sessionId:string;goals:{category:string;limit:number}[]}) {
  const {owner,category,subcategories}=useDashboardFilterSelection()
  const [period,setPeriod]=useState(() => {
    try { return sessionStorage.getItem('dash-month') || '' } catch { return '' }
  })
  const [retry,setRetry]=useState(0)
  const [scope,setScope]=useState<{key:string;sid:string;months:string[]}|null>()
  const [state,setState]=useState<{key:string;overview:MonthOverviewData|null}>()
  const scopeKey=JSON.stringify([sessionId,owner,category,subcategories,retry])
  const current=scope?.key===scopeKey ? scope : undefined
  const selected=current?.months.includes(period) ? period : current?.months[0]
  const key=JSON.stringify([scopeKey,selected])
  useEffect(()=>{
    if(!transactionsApi.getMonthlyChartV2) return
    const controller=new AbortController()
    const {signal}=controller
    async function load(){
      const sid=owner||category||subcategories.length ? await transactionsApi.scopeSession(sessionId,owner,signal,category,subcategories) : sessionId
      if(signal.aborted) return
      const data=await transactionsApi.getMonthlyChartV2(sid,'billing',signal)
      const months=data.months.map(m=>m.month).reverse()
      if(!signal.aborted) setScope({key:scopeKey,sid,months})
    }
    load().catch(()=>{ if(!signal.aborted) setScope(null) })
    return ()=>controller.abort()
  },[scopeKey,sessionId,owner,category,subcategories])
  useEffect(()=>{
    if(!current || !selected) return
    const controller=new AbortController()
    const {signal}=controller
    transactionsApi.getMonthOverview(current.sid,selected,'billing',signal)
      .then(overview=>{ if(!signal.aborted) setState({key,overview:overview.month===selected?overview:null}) })
      .catch(()=>{ if(!signal.aborted) setState({key,overview:null}) })
    return ()=>controller.abort()
  },[key,current,selected])
  const failed=<p role="alert">טעינת התקציב החודשי נכשלה. <button type="button" onClick={()=>{setScope(undefined);setRetry(n=>n+1)}}>נסו שוב</button></p>
  const loading=<p role="status">טוענים את החודש…</p>
  if(scope===null) return failed
  if(!current) return loading
  if(!selected) return <p>אין סיכום זמין לתכנון חודשי בסינון הזה.</p>
  const controls=<>
    <h2><ChartNoAxesCombined size={22}/> בדיקת תקציב לחודש</h2>
    <label>חודש חיוב<select value={selected} onChange={e=>setPeriod(e.target.value)}>{current.months.map(m=><option key={m} value={m}>{formatMonthLabel(m)}</option>)}</select></label>
  </>
  const overview=state?.key===key ? state.overview : undefined
  if(!overview) return <section className="plan-pane"><div>{controls}</div>{overview===null?failed:loading}</section>
  const partial=overview.spending_partial || overview.breakdown?.possible_debit_repeats
  const limited=!!owner || subcategories.length>0
  const lines=goals.filter(g=>!category||g.category===category).map(g=>({...g,amount:Math.round(100*(overview.categories.find(v=>v.name===g.category)?.expenses??0)),cap:Math.round(100*g.limit)}))
  const spent=lines.reduce((s,i)=>s+i.amount,0)
  const limit=lines.reduce((s,i)=>s+i.cap,0)
  return <section className="plan-pane">
    <div>
      {controls}
      <small>בהדמיה, היעדים השמורים משמשים כתקרה לחודש אחד. החישוב למטה נשאר לכל התקופה. ההדמיה מתייחסת לסינון הפעיל.</small>
      {partial ? <p role="status">ההוצאות דורשות בדיקה. יתרת התקציב לא מוצגת.</p> : limited && limit ? <p>ההוצאות מסוננות ולכן לא מוצגת יתרה מול היעד המלא.</p> : <div>{limit ? (spent>limit?'חריגה בקטגוריות שתוקצבו':'נותר בקטגוריות שתוקצבו') : 'הוצאות בחודש'} <strong>{money(limit?Math.abs(limit-spent):Math.round(100*overview.total_expenses))}</strong></div>}
    </div>
    <div className="plan-output">
      {lines.length ? lines.map(i=><div key={i.category} className="limit-row"><div>{i.category} <span>{money(i.amount)} מתוך {money(i.cap)}</span></div>
        {!partial && !limited && <progress max={Math.max(1,i.cap)} value={Math.max(0,Math.min(i.amount,i.cap))} className={i.amount>i.cap?'exceeded':''}/>}</div>) :
        <><h3>הוצאות מובילות החודש</h3>{[...overview.categories].filter(i=>i.expenses>0).sort((a,b)=>b.expenses-a.expenses).slice(0,4).map(i=><div key={i.name} className="limit-row"><div>{i.name}{money(Math.round(100*i.expenses))}</div></div>)}<small>הוסיפו יעד למטה כדי לבדוק את ההוצאה מול התקרה.</small></>}
    </div>
  </section>
}
