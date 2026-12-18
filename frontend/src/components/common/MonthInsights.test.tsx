import { render, screen, fireEvent } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { MonthDifference, MonthlyHistory } from './MonthInsights'

vi.mock('../dashboard/HistoryPlot', () => ({default: () => null}))

const months = ['11/2023','12/2023']
const data = {
  months, grand_total: 51.15,
  month_totals: {'11/2023': 25.65, '12/2023': 25.50},
  categories: Array.from({length:5}, (_,i) => ({
    name: String(i), total: 10.23, pct_of_grand: 20,
    months: {
      '11/2023': {amount:5.13,pct_of_month:20,delta_abs:0,delta_pct:0},
      '12/2023': {amount:5.10,pct_of_month:20,delta_abs:-0.03,delta_pct:0},
    },
  })),
}

it('accounts for the remaining categories to the agora and reverses the comparison', () => {
  const {container} = render(<MonthDifference data={data} basis="billing"/>)
  expect(container.querySelector('strong')).toHaveTextContent(/-.*0\.15/)
  expect(screen.getByText('יתר השינוי')).toHaveTextContent(/-.*0\.03/)
  fireEvent.click(screen.getByLabelText('החלפת חודשים'))
  expect(container.querySelector('strong')).toHaveTextContent(/\+.*0\.15/)
  expect(screen.getByText('יתר השינוי')).toHaveTextContent(/\+.*0\.03/)
})

it('suppresses comparisons for unfinished periods but not for partial ones', () => {
  const {container,rerender} = render(<MonthDifference data={{...data,partial_months:[months[0]]}} basis="transaction"/>)
  // A partial month is selectable with its recorded total, marked †, and the
  // caveat note appears while it is one of the compared months.
  expect(container).not.toBeEmptyDOMElement()
  expect(screen.getAllByRole('option').some(o => o.textContent?.includes('†'))).toBe(true)
  expect(container.textContent).toContain('פירוט אשראי חלקי')
  rerender(<MonthDifference data={{...data,months:['11/2023','01/2100']}} basis="transaction"/>)
  expect(container).toBeEmptyDOMElement()
})

it('avoids a fake monthly delta across a gap or a missing statement', () => {
  const entries = [{month:'09/2023',amount:40,income:110},{month:'11/2023',amount:30,income:60}]
  const {rerender} = render(<MonthlyHistory months={entries}/>)
  expect(screen.queryByText(/שינוי בהוצאות/)).toBeNull()
  rerender(<MonthlyHistory months={[...entries,{month:'12/2023', amount:20, spending_partial:true}]}/>)
  expect(screen.queryByText(/שינוי בהוצאות/)).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent('חלקי')
  rerender(<MonthlyHistory months={[...entries,{month:'12/2023',amount:10,income:100}]}/>)
  expect(screen.getByText(/שינוי בהוצאות/)).toHaveTextContent(/-.*20\.00/)
})

it('only compares complete periods and preserves missing values instead of rendering zero', () => {
  const entries = [{month:'11/2023',amount:40,income:110},{month:'12/2023',amount:30,income:60,possible_debit_repeats:1, possible_salary_repeats:1}]
  const {rerender} = render(<MonthlyHistory months={entries}/>)
  expect(screen.queryByText(/שינוי בהוצאות/)).toBeNull()
  expect(screen.getByText(/כפל משכורות/)).toBeVisible()
  expect(screen.getByText(/כפל חיובים/)).toBeVisible()
  expect(screen.getByRole('button',{pressed:true})).not.toHaveTextContent(/נטו/)
  rerender(<MonthlyHistory months={[entries[0],{month:'12/2023',amount:Number.NaN,income:0}]}/>)
  expect(screen.queryByText(/שינוי בהוצאות/)).toBeNull()
  expect(screen.getByRole('button',{pressed:true})).toHaveTextContent(/חסר נתון/)
  expect(document.body.textContent).not.toContain('NaN')
})

it('keeps the two complete months comparable alongside a third partial month', () => {
  const withPartial = {...data,months:[...months,'01/2024'],
    month_totals:{...data.month_totals,'01/2024':10},partial_months:['01/2024']}
  const {container}=render(<MonthDifference basis="billing" data={withPartial}/>)
  // The partial month is offered (marked †) but the defaults stay the two
  // complete months, so the headline delta is unchanged.
  expect(container.querySelector('strong')).toHaveTextContent(/-.*0\.15/)
  const options = screen.getAllByRole('option')
  expect(options).toHaveLength(6)
  expect(options.filter(o => o.textContent?.includes('†'))).toHaveLength(2)
  expect(container.textContent).not.toContain('פירוט אשראי חלקי')
})
