import { useId, useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { RawMonthlyData } from '../../services/types'
import { formatCurrency } from '../../utils/formatting'
import { formatMonthLabel, isOpenMonth } from '../../utils/monthComparison'
import './MonthlyActivity.css'

interface Props {
  months: RawMonthlyData['months']
  selected: string|null
  onSelect: (month:string)=>void
}

export default function HistoryPlot({months,selected,onSelect}:Props) {
  const gradient = 'chart'+useId().replace(/:/g,'')
  const [metric,setMetric]=useState<'amount'|'income'>('amount')
  const idx=months.findIndex(m=>m.month===selected)
  const start=Math.max(0,Math.min(months.length-6,idx<0?months.length-6:idx-4))
  // A partial month's recorded total is real data — plot it and flag it with
  // † below. Only suspected duplicate debits/salaries (totals that may be
  // double-counted) and missing values are withheld from the line.
  const points=months.slice(start,start+6).map(m=>({
    ...m,
    amount: m.possible_debit_repeats || !Number.isFinite(m.amount) ? null : m.amount,
    income: m.possible_salary_repeats || !Number.isFinite(m.income) ? null : m.income,
    label:formatMonthLabel(m.month).split(' ')[0],
  }))
  const tickDescription = (point: typeof points[number]) => {
    if (point[metric] != null) return formatCurrency(point[metric])
    if (metric === 'income' && point.possible_salary_repeats) return 'חשש לכפל משכורות'
    if (metric === 'amount' && point.possible_debit_repeats) return 'חשש לכפל חיובים'
    if (metric === 'amount' && point.spending_partial) return 'הוצאות חלקיות'
    return 'ללא נתון'
  }
  const repeats = points.some(m => metric === 'income' ? m.possible_salary_repeats : m.possible_debit_repeats)
  const color=metric==='amount'?'var(--ember)':'var(--success)'
  if(!points.length) return null
  return <div className="history-plot">
    <div className="desk-title"><h3>מגמה חודשית</h3><div className="view-pills">
      <button type="button" aria-pressed={metric==='amount'} onClick={()=>setMetric('amount')}>הוצאות</button>
      <button type="button" aria-pressed={metric==='income'} onClick={()=>setMetric('income')}>הכנסות</button>
    </div></div>
    {points.some(m => m[metric] != null) ? <div className="history-canvas" dir="ltr" data-chart-label="מגמה חודשית">
      <ResponsiveContainer width="100%" height="100%" minWidth={1}>
        <AreaChart data={points} margin={{top:14,bottom:6,left:0,right:20}} onClick={e=>{const item=points[e?.activeIndex==null ? -1 : Number(e.activeIndex)];if(item)onSelect(item.month)}}>
          <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".32"/><stop offset="1" stopColor={color} stopOpacity=".015"/></linearGradient></defs>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 5"/>
          <XAxis dataKey="month" hide padding={{left:16}}/>
          <YAxis width={54} tickMargin={4} interval={0} tickCount={4} tickLine={false} axisLine={false} tick={{fontSize:12,fill:'var(--text-muted)'}} tickFormatter={n=>Math.abs(n)>=1000?Number((n/1000).toFixed(1))+'K':String(n)} domain={['auto','auto']} />
          <Tooltip cursor={{stroke:'var(--text-secondary)',strokeDasharray:'4 4'}} content={({active,payload})=>{
            const point=payload?.[0]?.payload
            return active && point?.[metric] != null ? <div dir="rtl" className="history-tip">{formatMonthLabel(point.month)} · <bdi dir="ltr">{formatCurrency(point[metric])}</bdi></div>:null
          }}/>
          <Area dataKey={metric} type="monotone" stroke={color} strokeWidth={3.5} fill={'url(#'+gradient+')'} isAnimationActive={false}
            dot={({cx,cy,payload,index})=><circle key={index} cx={cx} cy={cy} r={payload?.[metric]==null?0:payload.month===selected?6:4} stroke={color} fill={payload?.month===selected?color:'var(--bg-card)'} strokeWidth={2.5}/>} />
        </AreaChart>
      </ResponsiveContainer>
    </div> : <p className="finance-muted">אין מספיק נתונים להצגת המגמה בחודשים האלה.</p>}
    <div className="history-ticks" dir="ltr" role="group" aria-label="בחירת חודש בתרשים">
      {points.map(m => <button type="button" key={m.month} aria-label={formatMonthLabel(m.month) + ' · ' + tickDescription(m)}
        aria-pressed={selected === m.month} onClick={() => onSelect(m.month)}>
        <span className="tick-full">{m.label}</span>
        <span className="tick-short">{m.month.slice(0, 2)}/{m.month.slice(-2)}</span>
        {m[metric] == null || (metric === 'amount' && m.spending_partial) ? ' †' : isOpenMonth(m.month) ? '*' : ''}
      </button>)}
    </div>
    {points.some(m=>m[metric]==null)&&<small>† חודשים עם סיכום חסר הושמטו מהקו.
      {repeats && (metric === 'income' ? ' גם הכנסות שיש בהן חשש לכפל משכורות הושמטו.' : ' גם הוצאות שיש בהן חשש לכפל חיובים הושמטו.')}
    </small>}
    {metric==='amount'&&points.some(m=>m.spending_partial&&m.amount!=null)&&<small>† חודשים עם סיכום חלקי מוצגים לפי ההוצאות שנקלטו.</small>}
    {points.some(m=>isOpenMonth(m.month))&&<small>* חודש פתוח או עתידי</small>}
  </div>
}
