import { useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { transactionsApi } from '../../services/api'
import type { Transaction } from '../../services/types'
import { formatCurrency, formatDate } from '../../utils/formatting'
import ActivityIcon from '../common/ActivityIcon'

interface Props {
  sessionId: string
  month: string | null
  owner: string | null
  dateType: 'transaction'|'billing'
  category: string
  subcategories: string[]
  onOpen: (tx: Transaction) => void
  onAll: () => void
}
export default function ActivityFeed({sessionId,month,owner,dateType,category,subcategories,onOpen,onAll}: Props) {
  const [transactions,setRows]=useState<Transaction[] | null>()
  const [retry,setRetry]=useState(0)
  const [filter,setFilter]=useState<'all'|'refund'|'settled'>('all')
  useEffect(()=>{
    if(!month) return
    const ctrl=new AbortController()
    async function load(selected:string){
      const sid=await transactionsApi.scopeSession(sessionId,owner,ctrl.signal,category,subcategories)
      if(ctrl.signal.aborted) return
      const data=await transactionsApi.getTransactions(sid,{month:selected,date_type:dateType,hide_salary:true,page_size:5,ledger_kind:filter==='refund'?'refunds':filter==='settled'?'settlements':'activity',sort_by:'תאריך',sort_order:'desc'},ctrl.signal)
      if(!ctrl.signal.aborted) setRows(data.transactions)
    }
    load(month).catch(()=>{if(!ctrl.signal.aborted) setRows(null)})
    return ()=>ctrl.abort()
  },[sessionId,month,owner,dateType,category,subcategories,filter,retry])
  return <section className="activity-pane">
    <div className="desk-title"><h2>תנועות אחרונות</h2><button aria-label="עסקאות החודש וייצוא" disabled={!month} onClick={onAll}>כל העסקאות <ArrowLeft size={16}/></button></div>
    <div className="view-pills">{([['all','עסקאות'],['refund','זיכויים'],['settled','חיובי אשראי בבנק']] as const).map(([value,text])=>
      <button type="button" disabled={!month} aria-pressed={filter===value} key={value} onClick={()=>{if(value!==filter){setRows(undefined);setFilter(value)}}}>{text}</button>)}</div>
    {transactions?.map((tx,i)=><button key={tx.id??i} className="feed-row" onClick={()=>onOpen(tx)}>
      <ActivityIcon category={tx.קטגוריה} name={tx.תיאור} bank={!!tx._settlement_status}/>
      <span><strong>{tx.תיאור}</strong><small>{tx._owner==='joint'?'משותף':tx._owner} {tx._settlement_status && tx._settlement_status!=='bank_only'?'· לא נוסף להוצאות':tx._is_refund?'· זיכוי':''}</small></span>
      <span>{tx.קטגוריה}</span><time>{formatDate(tx.תאריך)}</time>
      <bdi dir="ltr" className={tx.סכום>0?'amount-positive':''}>{formatCurrency(tx.סכום,true)}</bdi>
    </button>)}
    {!transactions?.length && <p>{!month?'אין חודש נבחר':transactions===null?'טעינת התנועות נכשלה':transactions?'אין תנועות מהסוג הזה בחודש הנבחר':'טוענים…'}</p>}
    {month && transactions===null && <button type="button" onClick={()=>{setRows(undefined);setRetry(n=>n+1)}}>נסו שוב</button>}
  </section>
}
