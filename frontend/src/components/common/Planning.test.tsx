import { screen, render, fireEvent } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { MonthPlan } from './Planning'

const {getMonthlyChartV2,getMonthOverview} = vi.hoisted(()=>({getMonthlyChartV2:vi.fn(),getMonthOverview:vi.fn()}))
vi.mock('../../lib/supabase',()=>({supabase:{}}))
vi.mock('../../services/api',()=>({ transactionsApi:{getMonthlyChartV2,getMonthOverview} }))

it('retains the selector during errors, never shows previous amounts, and recovers on retry', async ()=>{
  getMonthlyChartV2.mockResolvedValue({months:[{month:'11/2023'},{month:'12/2023'}]})
  getMonthOverview.mockResolvedValueOnce({month:'12/2023',categories:[],total_expenses:123.45})
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({month:'11/2023',categories:[],total_expenses:78.05})
  render(<MonthPlan sessionId="test" goals={[]}/>)
  expect(await screen.findByText(/123\.45/)).toBeVisible()
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'11/2023'}})
  expect(screen.queryByText(/123\.45/)).toBeNull()
  expect(await screen.findByRole('alert')).toHaveTextContent('נכשלה')
  expect(getMonthlyChartV2).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('combobox')).toHaveValue('11/2023')
  fireEvent.click(screen.getByText('נסו שוב'))
  expect(await screen.findByText(/78\.05/)).toBeVisible()
})
