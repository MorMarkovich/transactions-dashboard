import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { FilterProvider } from '../context/FilterContext'
import Cards from './Cards'
import Merchants from './Merchants'
import Trends from './Trends'

vi.mock('../lib/supabase', () => ({ supabase: {} }))
vi.mock('../components/dashboard/HistoryPlot', () => ({default: () => null}))
vi.mock('../services/api', () => {
  const cycle = {issuer:'בדיקה', charges_cents:300, credits_cents:0, spending_cents:300, rows:[], card:1}
  return {transactionsApi:{
    getOwners:vi.fn().mockResolvedValue(['A','B']),
    getCardStatements:vi.fn().mockResolvedValue({cycles:[
      {...cycle, owner:'A', billing_date:'2024-10-05'},
      {...cycle, owner:'B', billing_date:'2024-09-05'},
    ]}),
    getMerchants:vi.fn().mockResolvedValue({merchants:[{name:'חנות',count:2,total:3,average:1.5}],spending_partial:true}),
    getMonthlyChartV2:vi.fn().mockResolvedValue({months:[{month:'10/2024',amount:123.45,income:90}]}),
    getTrendStats:vi.fn().mockRejectedValue(new Error('offline')),
  }}
})

function mount(page: React.ReactNode) {
  return render(<MemoryRouter initialEntries={['/?session_id=example']}><FilterProvider>{page}</FilterProvider></MemoryRouter>)
}

it('discloses a month fallback and clears comparison inputs when owners change', async ()=>{
  mount(<Cards/>)
  const input = await screen.findByLabelText(/סכום החיוב בדוח המקורי/)
  fireEvent.change(input,{target:{value:'1.20'}})
  fireEvent.click(screen.getByRole('button',{name:'B'}))
  expect(screen.getByLabelText('חודש חיוב')).toHaveValue('09/2024')
  expect(screen.getByText(/מוצג החודש האחרון/)).toBeInTheDocument()
  expect(screen.getByLabelText(/סכום החיוב בדוח המקורי/)).toHaveValue('')
})

it('labels partial merchant rankings', async ()=>{
  mount(<Merchants/>)
  expect(await screen.findByText(/פירוט ההוצאות חלקי/)).toBeInTheDocument()
})

it('keeps trends interactive when optional statistics fail', async ()=>{
  mount(<Trends/>)
  expect(await screen.findByText(/טעינת הסטטיסטיקות נכשלה/)).toBeInTheDocument()
  expect(screen.getByRole('combobox')).toHaveValue('10/2024')
})
