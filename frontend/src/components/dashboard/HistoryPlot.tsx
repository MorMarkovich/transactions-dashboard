import { useId, useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { RawMonthlyData } from '../../services/types'
import { formatCurrency } from '../../utils/formatting'
import { formatMonthLabel, isOpenMonth } from '../../utils/monthComparison'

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
  const points=months.slice(start,start+6).map(m=>({...m,amount:m.spending_partial?null:m.amount, label:formatMonthLabel(m.month).split(' ')[0]}))
  const color=metric==='amount'?'var(--ember)':'var(--success)'
  if(!points.length) return null
  return <div className="history-plot">
    <div className="desk-title"><h3>מגמה חודשית</h3><div className="view-pills">
      <button aria-pressed={metric==='amount'} onClick={()=>setMetric('amount')}>הוצאות</button>
      <button aria-pressed={metric==='income'} onClick={()=>setMetric('income')}>הכנסות</button>
    </div></div>
    <div className="history-canvas" dir="ltr" data-chart-label="מגמה חודשית">
      <ResponsiveContainer width="100%" height="100%" minWidth={1}>
        <AreaChart data={points} margin={{top:14,bottom:6,left:0,right:20}} onClick={e=>{const item=points[e?.activeIndex==null ? -1 : Number(e.activeIndex)];if(item)onSelect(item.month)}}>
          <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".32"/><stop offset="1" stopColor={color} stopOpacity=".015"/></linearGradient></defs>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 5"/>
          <XAxis dataKey="month" hide padding={{left:16}}/>
          <YAxis width={54} tickMargin={4} interval={0} tickCount={4} tickLine={false} axisLine={false} tick={{fontSize:12,fill:'var(--text-muted)'}} tickFormatter={n=>Math.abs(n)>=1000?Number((n/1000).toFixed(1))+'K':String(n)} domain={['auto','auto']} />
          <Tooltip cursor={{stroke:'var(--text-secondary)',strokeDasharray:'4 4'}} content={({active,payload})=>{
            const point=payload?.[0]?.payload
            return active && point ? <div dir="rtl" className="history-tip">{formatMonthLabel(point.month)} · <bdi dir="ltr">{formatCurrency(point[metric])}</bdi></div>:null
          }}/>
          <Area dataKey={metric} type="monotone" stroke={color} strokeWidth={3.5} fill={'url(#'+gradient+')'} isAnimationActive={false}
            dot={({cx,cy,payload,index})=><circle key={index} cx={cx} cy={cy} r={payload[metric]==null?0:payload.month===selected?6:4} stroke={color} fill={payload.month===selected?color:'var(--bg-card)'} strokeWidth={2.5}/>} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
    <div className="history-ticks" dir="ltr" role="group" aria-label="בחירת חודש בתרשים">{points.map(m=><button key={m.month} aria-label={formatMonthLabel(m.month)+' · '+(m[metric]!=null?formatCurrency(m[metric]):'ללא נתון')} aria-pressed={selected===m.month} onClick={()=>onSelect(m.month)}>{m.label}{m[metric]==null?' †':isOpenMonth(m.month)?'*':''}</button>)}</div>
    {points.some(m=>m[metric]==null)&&<small>† חודשים עם סיכום חסר או חלקי הושמטו מהקו</small>}
    {points.some(m=>isOpenMonth(m.month))&&<small>* חודש פתוח או עתידי</small>}
  </div>
}
