import { expect, test, type Page } from '@playwright/test'

const user = {
  id: '00000000-0000-4000-8000-000000000004',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'dashboard@example.invalid',
  app_metadata: {},
  user_metadata: {},
  created_at: '2025-01-01T00:00:00Z',
}

const months = [
  { month: '06/2025', amount: 10210.5, income: 18500 },
  { month: '07/2025', amount: 11998.2, income: 18500 },
  { month: '08/2025', amount: 10750, income: 19500 },
  { month: '09/2025', amount: 11780, income: 19000 },
  { month: '10/2025', amount: 13725, income: 19000 },
]

const expenses = [
  { name: 'הוצאות שוטפות', expenses: 6811, income: 0 },
  { name: 'אוכל', expenses: 2600, income: 0 },
  { name: 'טיסות ותיירות', expenses: 1600, income: 0 },
  { name: 'בילויים', expenses: 1100, income: 0 },
  { name: 'קניות', expenses: 890, income: 0 },
  { name: 'תרופות וטיפולים', expenses: 724, income: 0 },
]
const transaction = { id: 1, תאריך: '2025-10-10', תאריך_חיוב: '2025-10-21', תיאור: 'קנייה במכולת', קטגוריה: 'אוכל', סכום: -120 }

async function openOverview(page: Page, withPace = false, withBankOutflow = false) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const expiration = Math.floor(Date.now() / 1000) + 3600
  await page.addInitScript(session => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify(session))
  }, {
    access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ exp: expiration, sub: user.id })}.c3ludGhldGlj`,
    refresh_token: 'synthetic-refresh', expires_at: expiration, expires_in: 3600, token_type: 'bearer', user,
  })
  await page.route('http://127.0.0.1:54321/**', route => route.fulfill({ json: new URL(route.request().url()).pathname === '/auth/v1/user' ? { user } : [] }))
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    const month = url.searchParams.get('month') ?? ''
    const selected = months.find(item => item.month === month)
    const catalog = { categories: [], subcategories: { אוכל: [{ name: 'מכולת' }] } }
    switch (url.pathname) {
      case '/api/metrics':
        return route.fulfill({ json: { total_transactions: 105, total_income: 19000, total_expenses: 13725, average_transaction: 130, has_billing_date: true } })
      case '/api/owners':
        return route.fulfill({ json: ['מור', 'שלי'] })
      case '/api/categories':
        return route.fulfill({ json: expenses.map(item => item.name) })
      case '/api/categories/catalog':
        return route.fulfill({ json: catalog })
      case '/api/session/scope':
        return route.fulfill({ json: { session_id: 'overview-demo::filtered' } })
      case '/api/charts/v2/monthly':
        expect(url.searchParams.get('include_income')).toBe('true')
        return route.fulfill({ json: { months: months.map(item => withBankOutflow && item.month === '10/2025' ? { ...item, spending_partial: true } : item) } })
      case '/api/charts/v2/month-overview': {
        const transactionBasis = url.searchParams.get('date_type') === 'transaction'
        const cumulative = month === '10/2025'
          ? [...Array(17).fill(transactionBasis ? 7100 : 7000), transactionBasis ? 8400 : 8300]
          : month === '09/2025' ? [...Array(17).fill(7600), transactionBasis ? 8750 : 8700, ...Array(12).fill(11780)]
            : month === '07/2025' ? [...Array(30).fill(11100), 11998.2]
              : month === '06/2025' ? Array(30).fill(10210.5) : null
        return route.fulfill({ json: {
          month, total_expenses: selected?.amount ?? 0, total_income: selected?.income ?? 0,
          transaction_count: selected ? 105 : 0,
          categories: !selected ? [] : month === '10/2025' ? expenses : [{ name: 'אוכל', expenses: selected.amount, income: 0 }],
          ...(withBankOutflow && month === '10/2025' ? { imported_bank_outflow: {
            currency: 'ILS', posted_debits_cents: 1565001, issuer_debits_cents: 1200000, other_debits_cents: 365001,
          }, settlement_comparisons: [{
            issuer: 'MAX', detail_owner: 'דוגמה', day: '2025-10-21', bank_cents: 15050,
            detail_cents: 15431, included_cents: 14900,
          }], settlements: { currency: 'ILS', matched_import_cents: 0, unresolved_cents: 15050, bank_only_cents: 0 } } : {}),
          ...(withPace ? { cumulative_expenses: cumulative } : {}),
        } })
      }
      case '/api/charts/v2/category-snapshot':
        return route.fulfill({ json: { categories: [], total: 0, total_count: 0, month_count: 0, last_month: null, prev_month: null } })
      case '/api/charts/v2/category-transactions':
        return route.fulfill({ json: { transactions: [transaction], total: 120, count: 1 } })
      case '/api/transactions':
        return route.fulfill({ json: { transactions: [transaction], total: 1, total_expenses: 120, expense_count: 1, median_transaction: 120 } })
      case '/api/income-analysis': {
        const salary = { name: 'משכורת לדוגמה', value: 19000, count: 1 }
        return route.fulfill({ json: {
          total: 19000, count: 1, average: 19000,
          sources: [salary], months: [{ ...salary, name: '10/2025' }], categories: [],
          transactions: [{ id: 3, date: '2025-10-01', source: salary.name, amount: salary.value, category: 'משכורת', account: 'חשבון דוגמה', notes: 'תלוש לדוגמה' }],
        } })
      }
      case '/api/export':
        return route.fulfill({ body: 'synthetic-download', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      default:
        return route.fulfill({ status: 503, json: {} })
    }
  })
  await page.goto('/?session_id=overview-demo')
  await expect(page.getByRole('heading', { name: 'סקירה פיננסית' })).toBeVisible()
}

test('dashboard months, category details and Excel stay on the selected reporting period', async ({ page }, testInfo) => {
  await openOverview(page)
  const overview = page.getByRole('region', { name: 'תמונת מצב חודשית' })
  await expect(overview.getByText(/13,725/)).toBeVisible()
  await expect(overview.getByText(/5,275/)).toBeVisible()
  const category = page.getByRole('region', { name: 'לאן הלך הכסף?' })
  await category.getByRole('button', { name: /כל 6 הקטגוריות/ }).click()
  await expect(category.getByRole('button', { name: /תרופות וטיפולים/ })).toBeVisible()

  await testInfo.attach('overview', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

  const detail = page.waitForRequest(request => new URL(request.url()).pathname === '/api/charts/v2/category-transactions')
  await category.getByRole('button', { name: /אוכל/ }).click()
  const detailParams = new URL((await detail).url()).searchParams
  expect(detailParams.get('month')).toBe('10/2025')
  await expect(page.getByRole('dialog').getByText('קנייה במכולת', { exact:true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('html')).not.toHaveCSS('overflow-y', 'hidden')

  const activity = page.getByRole('group', { name: 'בחירת חודש בתרשים' })
  await activity.getByRole('button', { name: /ספטמבר 2025/ }).click()
  await expect(activity.getByRole('button', { name: /ספטמבר 2025/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(overview.locator('.finance-main-amount')).toContainText('11,780')

  await page.getByText('סינון תצוגה', { exact: true }).click()
  await page.getByRole('button', { name: 'תאריך עסקה', exact: true }).click()
  await expect(overview.locator('.finance-main-amount')).toContainText('11,780')
  await overview.locator('.audit-details > summary').click()
  await overview.getByRole('button', { name: 'עסקאות החודש וייצוא' }).click()

  await expect(page).toHaveURL(/\/transactions\?/)
  const ledgerUrl = new URL(page.url())
  expect(ledgerUrl.pathname).toBe('/transactions')
  expect(ledgerUrl.searchParams.get('month')).toBe('09/2025')
  expect(ledgerUrl.searchParams.get('date_type')).toBe('transaction')
  await expect(page.getByRole('heading', { name: 'עסקאות', exact: true })).toBeVisible()
  await expect(page.locator('.active-filter-banner').getByText('ספטמבר 2025', { exact: true })).toBeVisible()

  const exportRequest = page.waitForRequest(request => new URL(request.url()).pathname === '/api/export')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'ייצוא לאקסל' }).click()
  const exportParams = new URL((await exportRequest).url()).searchParams
  expect(exportParams.get('month')).toBe('09/2025')
  expect(exportParams.get('date_type')).toBe('transaction')
  expect((await download).suggestedFilename()).toBe('transactions.xlsx')
  await page.getByRole('button', { name: 'הצגת כל החודשים' }).click()
  await expect(page).toHaveURL(url => !url.searchParams.has('month'))
})

test('the dashboard fits a narrow RTL viewport in both colour schemes', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await openOverview(page)
  await expect(page.getByRole('region', { name: 'תמונת מצב חודשית' }).getByText(/13,725/)).toBeVisible()
  const noHorizontalScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  expect(await noHorizontalScroll()).toBe(true)
  await testInfo.attach('overview-320-dark', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  await page.getByRole('button', { name: 'מעבר למצב בהיר' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  expect(await noHorizontalScroll()).toBe(true)
  await testInfo.attach('overview-320-light', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})

test('workspace search, navigation and income details keep the signed-in context', async ({ page }, testInfo) => {
  await openOverview(page)
  const search = page.getByRole('button', { name: 'חיפוש', exact: true })
  await expect(search).toHaveCount(1)
  await search.focus()
  await search.click()
  const finder = page.getByRole('dialog', { name: 'חיפוש עמוד או פעולה' })
  const searchInput = finder.getByRole('textbox')
  await expect(searchInput).toBeFocused()
  await searchInput.press('Escape')
  await expect(finder).toBeHidden()
  await expect(search).toBeFocused()
  await search.click()
  await searchInput.fill('הכנסות')
  await searchInput.press('Enter')
  await expect(page).toHaveURL(/\/income\?session_id=overview-demo$/)
  await expect(page.getByRole('heading', { name: 'כל ההכנסות (1)' })).toBeVisible()

  const detail = page.getByRole('button', { name: /פרטי הכנסה: משכורת לדוגמה/ })
  await detail.focus()
  await detail.press('Enter')
  await expect(detail).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByText('תלוש לדוגמה')).toBeVisible()
  await detail.press('Space')
  await expect(detail).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByText('תלוש לדוגמה')).toBeHidden()

  const desktop = testInfo.project.name === 'desktop-1280'
  if (!desktop) {
    await page.getByRole('navigation', { name: 'ניווט מהיר' }).getByRole('button', { name: 'פתח תפריט' }).click()
  }
  const nav = page.getByRole('navigation', { name: desktop ? 'ניווט ראשי' : 'ניווט בסביבת העבודה' })
  await expect(nav.getByRole('link', { name: 'הכנסות' })).toHaveAttribute('aria-current', 'page')
  await nav.getByRole('link', { name: 'עסקאות' }).click()
  await expect(page).toHaveURL(/\/transactions\?session_id=overview-demo$/)
  const ledger = page.getByText('קנייה במכולת', { exact: true }).filter({ visible: true })
  const analysis = page.getByText('סיכום וניתוח לפי קטגוריה', { exact: true })
  await expect(ledger).toBeVisible()
  await expect(analysis).toBeVisible()
  expect(await ledger.evaluate(element => {
    const summary = document.querySelector('.tx-analysis > summary')
    return Boolean(summary
      && (element.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING)
      && element.getBoundingClientRect().bottom <= summary.getBoundingClientRect().top)
  })).toBe(true)
  await analysis.click()
  const median = page.locator('.workspace-metric').filter({ hasText: 'חציון הוצאה' })
  await expect(median).toContainText('120.00')
  await expect(page.getByRole('button', { name: 'ייצוא לאקסל' })).toBeEnabled()

  if (desktop) {
    await search.click()
    await expect(searchInput).toBeFocused()
    await page.setViewportSize({ width: 800, height: 800 })
    await expect(page.locator('.workspace-search')).toHaveCount(0)
    await searchInput.press('Escape')
    await expect(search).toBeFocused()
  }
})

test('spending pace compares equal days and keeps future charges separate', async ({ page, hasTouch }, testInfo) => {
  await page.clock.setFixedTime(new Date('2025-10-18T10:00:00Z'))
  await openOverview(page, true)

  const pace = page.getByRole('region', { name: 'קצב ההוצאות' })
  const slider = pace.getByRole('slider', { name: 'יום להשוואת ההוצאות' })
  await expect(slider).toHaveValue('18')
  await expect(pace.getByText(/8,300\.00/)).toBeVisible()
  await expect(pace.getByText(/8,700\.00/)).toBeVisible()
  await expect(pace.getByText(/400\.00.*פחות/)).toBeVisible()
  await expect(page.getByText('כולל חיובים עתידיים')).toBeVisible()
  await expect(page.getByText(/5,425\.00.*שתאריכן בהמשך/)).toBeVisible()
  await page.locator('.audit-details > summary').click()
  await expect(page.getByLabel('הוצאות ביחס להכנסות')).toContainText('72.2%')
  await expect(pace.locator('.recharts-area-curve')).toBeVisible()
  await expect(pace.locator('.recharts-line-curve')).toBeVisible()
  const guide = pace.locator('.recharts-reference-line-line')
  const startingGuide = await guide.getAttribute('x1')

  await slider.press('ArrowLeft')
  await expect(slider).toHaveValue('17')
  await expect(slider).toHaveAttribute('aria-valuetext', /יום 17.*7,000\.00.*7,600\.00/)
  await expect(pace.getByText(/600\.00.*פחות/)).toBeVisible()
  await expect(guide).not.toHaveAttribute('x1', startingGuide ?? '')
  if (hasTouch) {
    const width = await slider.evaluate(element => element.clientWidth)
    await slider.tap({ position: { x: width / 4, y: 15 } })
    expect(Number(await slider.inputValue())).toBeLessThan(17)
  }

  await page.getByText('סינון תצוגה', { exact: true }).click()
  await page.getByRole('button', { name: 'תאריך עסקה', exact: true }).click()
  await expect(slider).toHaveValue('18')
  await expect(pace.getByText(/8,400\.00/)).toBeVisible()
  await expect(pace.getByText(/8,750\.00/)).toBeVisible()
  await expect(pace.getByText(/350\.00.*פחות/)).toBeVisible()

  await page.getByText('מה השתנה בין סיכומי החודשים?', { exact: true }).click()
  const fullMonth = page.locator('.finance-period-changes')
  await expect(fullMonth.getByText(/1,945\.00/)).toBeVisible()
  await fullMonth.getByRole('button', { name: /הוצאות שוטפות/ }).click()
  await expect(page.getByRole('dialog').getByText('קנייה במכולת', { exact:true })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'חודש קודם עם נתונים' }).click()
  await expect(slider).toHaveValue('30')
  await expect(pace.getByText(/11,780\.00/)).toBeVisible()
  await expect(pace.getByText('אין נתוני השוואה לחודש הקודם.')).toBeVisible()

  await page.getByRole('group', { name: 'בחירת חודש בתרשים' }).getByRole('button', { name: /יולי 2025/ }).click()
  await expect(slider).toHaveValue('30')
  await expect(pace.getByText(/10,210\.50/)).toBeVisible()
  await slider.press('ArrowRight')
  await expect(slider).toHaveValue('31')
  await expect(pace.getByText('יוני 2025', { exact: true })).toBeVisible()
  await expect(pace.getByText('החודש הקודם הסתיים לפני היום הזה.')).toBeVisible()

  await page.setViewportSize({ width: 320, height: 740 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  for (const theme of ['dark', 'light']) {
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await testInfo.attach(`spending-pace-${theme}`, { body: await pace.screenshot(), contentType: 'image/png' })
    if (theme === 'dark') await page.getByRole('banner').getByRole('button', { name: 'מעבר למצב בהיר' }).click()
  }
})


test('bank-posted outflow stays separate from spending and shows its breakdown', async ({ page }, info) => {
  await openOverview(page, false, true)
  const overview = page.getByRole('region', { name: 'תמונת מצב חודשית' })
  await expect(overview.locator('.finance-main-amount')).toContainText('13,725.00')
  await expect(overview.getByRole('status')).toContainText('150.50')
  await expect(overview.getByRole('status')).toContainText('3.81')
  await overview.getByText('פירוט לפי מועד חיוב').click()
  await expect(overview.getByText('21.10.2025')).toBeVisible()
  await expect(overview.locator('.settlement-note li')).toContainText('149.00')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await expect(overview.locator('.finance-net')).toContainText('5,275')
  await expect(overview.locator('.finance-partial-tag')).toHaveText('סיכום חלקי')
  await expect(overview.getByText(/לא זמין/)).toHaveCount(0)
  await expect(overview.getByText('הוצאות ביחס להכנסות')).toHaveCount(0)
  await expect(overview.getByText(/ההשוואה לא מוצגת/)).toBeVisible()
  const chart = page.getByRole('region', { name: 'הכנסות מול הוצאות' })
  const partialMonth = chart.getByRole('button', { name: /אוקטובר 2025.*הוצאות חלקיות/ })
  await expect(partialMonth).toBeVisible()
  await expect(partialMonth.locator('.finance-expense-marker')).toBeVisible()
  await expect(partialMonth.locator('.finance-income-marker')).toBeVisible()
  await expect(chart.getByText(/עמודות מפוספסות/)).toBeVisible()
  const bank = overview.getByText('חיובים שירדו בבנק לפי תאריך התנועה:', { exact: false })
  await expect(bank).toContainText('15,650.01')
  await bank.click()
  await expect(overview.getByText('12,000.00', { exact: false })).toBeVisible()
  await expect(overview.getByText('3,650.01', { exact: false })).toBeVisible()
  await info.attach('bank-reconciliation-overview', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  await info.attach('bank-reconciliation-chart', { body: await chart.screenshot(), contentType: 'image/png' })
})

test('account actions open below the avatar without moving the topbar or clipping either action', async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 640 } : { width: 1672, height: 800 })
  await openOverview(page)
  const header = page.getByRole('banner')
  const trigger = header.getByLabel(/תפריט חשבון/)
  const panel = header.locator('.orbit-account-actions')
  const settings = panel.getByRole('link', { name: 'הגדרות חשבון' })
  const signOut = panel.getByRole('button', { name: 'התנתק', exact: true })
  await expect(panel).toBeHidden()
  await expect(trigger).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const closed = await trigger.boundingBox()
  await trigger.click()
  await expect(settings).toBeVisible()
  await expect(signOut).toBeVisible()
  expect(await trigger.boundingBox()).toEqual(closed)
  await expect(trigger).toBeInViewport({ ratio: 1 })
  await expect(panel).toBeInViewport({ ratio: 1 })
  const popup = (await panel.boundingBox())!
  expect(popup.y).toBeGreaterThanOrEqual(closed!.y + closed!.height)
  for (const action of [settings, signOut]) {
    const bounds = (await action.boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(popup.x)
    expect(bounds.y).toBeGreaterThanOrEqual(popup.y)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(popup.x + popup.width)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(popup.y + popup.height)
    expect(bounds.height).toBeGreaterThanOrEqual(44)
    await action.click({ trial: true })
  }
  await signOut.focus()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(trigger).toBeFocused()
  await trigger.click()
  await settings.click()
  await expect(page).toHaveURL(/\/account\?session_id=overview-demo$/)
  await expect(panel).toBeHidden()
})

test('workspace rail keeps data navigation and file upload reachable at short heights', async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 620 } : { width: 1280, height: 680 })
  await openOverview(page)
  await page.getByRole('button', { name: 'פתח תפריט', exact: true }).click()
  const rail = page.locator('aside.sidebar')
  const data = rail.getByRole('link', { name: 'חשבונות ונתונים' })
  const upload = rail.getByText('העלאת קובץ', { exact: true })
  await data.scrollIntoViewIfNeeded()
  expect(await data.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)
    return hit !== null && element.contains(hit)
  })).toBe(true)
  await upload.click()
  await expect(rail.locator('details.sidebar-upload-section')).toHaveAttribute('open', '')
  await expect(rail.getByRole('button', { name: 'פורמטים נתמכים' })).toBeVisible()
  await upload.click()
  await expect(rail.locator('details.sidebar-upload-section')).not.toHaveAttribute('open', '')
  const signOut = rail.getByRole('button', { name: 'התנתק', exact: true })
  const railFits = () => signOut.evaluate(element => {
    const { top, bottom } = element.getBoundingClientRect()
    return top >= 0 && bottom <= window.innerHeight
  })
  await upload.focus()
  await page.keyboard.press('Tab') // Account settings
  await page.keyboard.press('Tab') // Sign out
  await expect(signOut).toBeFocused()
  await expect.poll(railFits).toBe(true)
  if (!isMobile) {
    await rail.hover()
    await page.mouse.wheel(0, -800)
    await expect.poll(() => rail.evaluate(element => element.scrollTop)).toBe(0)
    await page.mouse.wheel(0, 800)
    await expect.poll(railFits).toBe(true)
  }
  await data.click()
  await expect(page).toHaveURL(/\/data-management\?session_id=overview-demo$/)
})

test('card statements keep people, matching digits and month comparisons separate', async ({ page }) => {
  await openOverview(page)
  const example = {
    issuer: 'ישראכרט', owner: 'שלי', last_four: '1234', card: 1,
    billing_date: '2025-10-02', charges_cents: 20020, credits_cents: 1005, spending_cents: 19015,
    rows: [
      { day: '2025-09-10', amount_cents: -20020, included: true, merchant: 'חנות לדוגמה', category: 'אוכל' },
      { day: '2025-09-13', amount_cents: 1005, included: true, merchant: 'זיכוי לדוגמה', category: 'אוכל' },
    ],
  }
  await page.route('**/api/card-statements*', route => route.fulfill({ json: {
    skipped: 0, pending: 0, cycles: [
      example,
      { ...example, card: 2, charges_cents: 24021, spending_cents: 23016, rows: [{ ...example.rows[0], amount_cents: -24021 }, example.rows[1]] },
      { ...example, owner: 'מור', last_four: null, card: null },
      { ...example, billing_date: '2025-09-02' },
    ],
  } }))
  await page.getByRole('button', { name: 'פירוט אשראי' }).click()
  await page.getByRole('button', { name: 'שלי', exact: true }).click()
  const face = page.locator('.cycle-plastic')
  await expect(face).toContainText('190.15')
  await page.getByRole('button', { name: /כרטיס 2/ }).click()
  await expect(face).toContainText('230.16')
  const input = page.getByLabel('סכום החיוב בדוח המקורי')
  await input.fill('230.15')
  await expect(page.locator('.statement-check')).toContainText('0.01')
  await page.getByRole('button', { name: 'חודש חיוב קודם' }).click()
  await expect(input).toHaveValue('')
  await expect(face).toContainText('02/09/2025')
  await page.getByRole('button', { name: 'מור', exact: true }).click()
  await expect(face).toContainText('ללא מזהה כרטיס')
  await expect(face).not.toContainText('1234')
  await expect(page.locator('.statement-note')).toBeVisible()
  await page.setViewportSize({ width: 320, height: 700 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})


test('keyboard and close controls dismiss only the active drawer and release the page', async ({ page }) => {
  await openOverview(page)
  const category = page.getByRole('region', { name: 'לאן הלך הכסף?' })
  const food = category.getByRole('button', { name: /אוכל/ })
  const panel = page.getByRole('dialog', { name: /עסקאות בקטגוריה אוכל/ })
  await food.click()
  await expect(panel.getByRole('button', { name: 'סגור', exact: true })).toBeFocused()
  await panel.getByText('קנייה במכולת', { exact: true }).click()
  const detail = page.getByRole('dialog', { name: 'פרטי עסקה' })
  await expect(detail).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(detail).toHaveCount(0)
  await expect(panel).toBeVisible()
  await panel.getByRole('button', { name: 'סגור', exact: true }).click()
  await expect(panel).toHaveCount(0)
  await food.click()
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(page.locator('.mobile-bottom-nav[inert], .orbit-topbar[inert]')).toHaveCount(0)
  await page.getByRole('group', { name: 'בחירת חודש בתרשים' }).getByRole('button', { name: /ספטמבר 2025/ }).click()
  await expect(page.locator('.finance-main-amount')).toContainText('11,780')
})

test('paired bars survive slow month changes, complete and partial periods and returning from trend', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await openOverview(page, false, true)
  const amount = page.locator('.finance-main-amount')
  await expect(amount).toContainText('13,725.00')
  const plot = page.getByRole('group', { name: 'בחירת חודש בתרשים' })
  const original = await plot.elementHandle()
  const checkBars = async () => {
    expect(await original?.evaluate(el => el.isConnected)).toBe(true)
    const pairs = plot.getByRole('button')
    await expect(pairs).toHaveCount(months.length)
    const geometry = await pairs.evaluateAll(nodes => nodes.map(node => {
      const bounds = node.getBoundingClientRect()
      const bars = ['.finance-expense-marker', '.finance-income-marker'].map(selector => {
        const bar = node.querySelector(selector)!
        const box = bar.getBoundingClientRect()
        const style = getComputedStyle(bar)
        return {
          left: box.left, right: box.right, height: box.height,
          visible: box.width > 1 && box.height > 1 && style.visibility === 'visible'
            && Number(style.opacity) > 0 && box.left >= bounds.left && box.right <= bounds.right,
        }
      })
      return { bars, label: node.getAttribute('aria-label') }
    }))
    for (const [i, pair] of geometry.entries()) {
      const [expense, income] = pair.bars
      expect(expense.visible && income.visible, pair.label ?? '').toBe(true)
      expect(expense.right).toBeLessThanOrEqual(income.left)
      // Both columns use the same money scale. A collapsed 2px strip or
      // a stale height after a month change must not pass a visibility test.
      expect(Math.abs(expense.height - income.height * months[i].amount / months[i].income)).toBeLessThan(1)
    }
  }
  await checkBars()
  const details = responseGate()
  await page.route('**/api/charts/v2/month-overview?**', async route => {
    if (new URL(route.request().url()).searchParams.get('month') === '07/2025') await details.pending
    await route.fallback()
  })
  const choose = (name: RegExp) => plot.getByRole('button', { name }).click()
  await choose(/ספטמבר 2025/)
  await expect(amount).toContainText('11,780.00')
  await checkBars()
  const pending = page.waitForRequest(req => new URL(req.url()).searchParams.get('month') === '07/2025' && req.url().includes('month-overview'))
  try {
    await choose(/יולי 2025/)
    await pending
    await checkBars()
    // The monthly series can supply two known totals right away. The net and
    // categories need details to exclude pending reconciliation or duplicates.
    await expect(page.locator('.statement-hero')).toHaveAttribute('aria-busy', 'true')
    await expect(amount).toContainText('11,998.20')
    await expect(page.locator('.finance-income')).toContainText('18,500.00')
    await expect(page.locator('.finance-net')).not.toContainText('₪')
    await expect(page.locator('.finance-categories .finance-rank')).toHaveCount(0)
    await choose(/אוקטובר 2025/)
  } finally {
    details.release()
  }
  await expect(page.locator('.statement-hero')).toHaveAttribute('aria-busy', 'false')
  await expect(amount).toContainText('13,725.00')
  await checkBars()
  await expect(page.locator('.activity-pane')).toHaveCount(1)
  await expect(page.locator('.finance-categories')).toHaveCount(1)
  const chart = page.getByRole('region', { name: 'הכנסות מול הוצאות' })
  await chart.getByRole('button', { name: 'מגמה', exact: true }).click()
  await chart.getByRole('button', { name: 'עמודות', exact: true }).click()
  await expect(plot.locator('button[aria-pressed=true]')).toHaveAccessibleName(/אוקטובר 2025.*הוצאות חלקיות/)
  expect(errors).toEqual([])
})

test('an unavailable owner month is explained, and a broken scope cannot display household totals', async ({ page }) => {
  await openOverview(page)
  const amount = page.locator('.finance-main-amount')
  await expect(amount).toContainText('13,725.00')
  const switcher = page.getByRole('group', { name: 'סינון לפי בעלים' })
  await page.route('**/api/charts/v2/monthly?**', route => {
    if (new URL(route.request().url()).searchParams.get('sessionId')?.includes('filtered')) {
      return route.fulfill({ json: { months: [months[3]] } })
    }
    return route.fallback()
  })
  await switcher.getByRole('button', { name: 'שלי' }).click()
  await expect(amount).toContainText('11,780.00')
  await expect(page.getByText(/אין נתונים עבור אוקטובר 2025/)).toBeVisible()
  await switcher.getByRole('button', { name: 'הכל' }).click()
  await expect(amount).toContainText('13,725.00')
  await page.route('**/api/session/scope', route => route.fulfill({ json: {} }))
  await switcher.getByRole('button', { name: 'מור' }).click()
  await expect(page.getByText('לא ניתן לטעון את הסקירה כרגע.')).toBeVisible()
  await expect(amount).toHaveCount(0)
  await page.getByRole('button', { name: 'איפוס מסננים' }).click()
  await expect(amount).toContainText('13,725.00')
})

test('salary-only selection and month stay active when switching account owners', async ({ page }) => {
  await openOverview(page)
  await page.goto('/income?session_id=overview-demo')
  const salary = page.getByRole('button', { name: 'משכורות בלבד' })
  await salary.click()
  const month = page.locator('.income-filters .ui-select-trigger[aria-label="חודש"]')
  await month.click()
  await page.getByRole('option', { name: '10/2025' }).click()
  await expect(month).toContainText('10/2025')
  const request = page.waitForRequest(req => {
    const url = new URL(req.url())
    return url.pathname === '/api/income-analysis' && url.searchParams.get('sessionId') === 'overview-demo::filtered'
  })
  await page.getByRole('group', { name: 'סינון לפי בעלים' }).getByRole('button', { name: 'שלי' }).click()
  const params = new URL((await request).url()).searchParams
  expect(params.get('category')).toBe('משכורת')
  expect(params.get('month')).toBe('10/2025')
  expect(params.get('date_type')).toBe('billing')
  await expect(salary).toHaveAttribute('aria-pressed', 'true')
  await expect(month).toContainText('10/2025')
  await expect(page.locator('.workspace-metric strong').first()).toContainText('19,000.00')
})

// Hold responses until the browser reaches the asserted UI state. These checks
// test request dependencies and ordering, not a particular CI machine's speed.
function responseGate() {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  return { pending, release }
}

test('owner widgets can paint and navigate while secondary data is pending', async ({ page }) => {
  await openOverview(page)
  const amount = page.locator('.finance-main-amount')
  await expect(amount).toContainText('13,725.00')

  const background = responseGate()
  const scopes: string[] = []
  const snapshots: URLSearchParams[] = []
  const deferred: string[] = []
  let incomeRequests = 0
  await page.route('**/api/**', async route => {
    const req = route.request()
    const { pathname, searchParams } = new URL(req.url())
    if (pathname === '/api/session/scope') scopes.push(req.postDataJSON().owner)
    if (searchParams.get('sessionId') === 'overview-demo::filtered') {
      if (pathname === '/api/charts/v2/income-sources') {
        incomeRequests++
        await background.pending
        return route.fulfill({ json: { total: 75500, sources: [{ name: 'שכר בדיקה', value: 75500, count: 4 }] } })
      }
      if (pathname === '/api/metrics' || pathname.startsWith('/api/analytics/')) {
        deferred.push(pathname)
        await background.pending
      }
      if (pathname === '/api/charts/v2/category-snapshot') snapshots.push(searchParams)
      if (pathname === '/api/charts/v2/monthly') return route.fulfill({ json: { months: months.slice(0, 4) } })
    }
    await route.fallback()
  })

  try {
    const owner = page.getByRole('group', { name: 'סינון לפי בעלים' })
    await owner.getByRole('button', { name: 'שלי' }).click()
    await expect(amount).toContainText('11,780.00')
    const plot = page.getByRole('group', { name: 'בחירת חודש בתרשים' })
    const active = plot.getByRole('button', { pressed: true })
    await expect(active).toHaveAccessibleName(/ספטמבר 2025.*11,780.*19,000/)
    await expect(active.locator('.finance-income-marker')).toBeVisible()
    await expect(active.locator('.finance-expense-marker')).toBeVisible()

    await plot.getByRole('button', { name: /יולי 2025/ }).click()
    await expect(active).toHaveAccessibleName(/יולי 2025.*11,998\.20.*18,500/)
    await expect(amount).toContainText('11,998.20')
    await expect(page.locator('.finance-categories')).toContainText('11,998.20')
    await expect(page.locator('.activity-pane .feed-row')).toBeVisible()
    expect(snapshots).toHaveLength(0)
    expect(deferred).toEqual([])
    expect(incomeRequests).toBe(1)

    await page.getByText('ניתוח קטגוריות וניהול סיווגים', { exact: true }).click()
    await expect(page.getByRole('region', { name: 'סיכום הוצאות לפי קטגוריה' })).toContainText('07/2025')
    expect(snapshots.map(params => [params.get('month_from'), params.get('month_to')])).toEqual([['07/2025', '07/2025']])
    expect(scopes).toEqual(['שלי'])
  } finally {
    background.release()
  }
  await expect(page.getByTitle('שכר בדיקה')).toBeVisible()
  await expect(amount).toContainText('11,998.20')
  expect(await page.pageErrors()).toEqual([])
})

test('a late response cannot replace the latest owner totals, chart, categories or feed', async ({ page }) => {
  await openOverview(page)
  const amount = page.locator('.finance-main-amount')
  const feed = page.locator('.activity-pane')
  const categories = page.locator('.finance-categories')
  const owner = page.getByRole('group', { name: 'סינון לפי בעלים' })
  await expect(amount).toContainText('13,725.00')
  await expect(feed).toContainText('קנייה במכולת')
  const gate = responseGate()
  const first = { name: 'מור', id: 'first', amount: 818.01, income: 931.02, item: 'מאפייה' }
  const second = { name: 'שלי', id: 'second', amount: 806.93, income: 935.07, item: 'קונדיטוריה' }
  await page.route('**/api/**', async route => {
    const req = route.request()
    const { pathname, searchParams } = new URL(req.url())
    if (pathname === '/api/session/scope') {
      const person = req.postDataJSON().owner === first.name ? first : second
      return route.fulfill({ json: { session_id: person.id } })
    }
    const person = [first, second].find(row => row.id === searchParams.get('sessionId'))
    if (!person) return route.fallback()
    const { amount, income, item } = person
    if (pathname === '/api/charts/v2/monthly') {
      return route.fulfill({ json: { months: [{ month: '10/2025', amount, income }] } })
    }
    if (searchParams.get('month') !== '10/2025') return route.fallback()
    if (pathname === '/api/charts/v2/month-overview') {
      if (person === first) await gate.pending
      return route.fulfill({ json: {
        month: '10/2025', total_expenses: amount, total_income: income, transaction_count: 1,
        categories: [{ name: 'אוכל', expenses: amount, income: 0 }],
      } })
    }
    if (pathname === '/api/transactions') {
      return route.fulfill({ json: {
        transactions: [{ ...transaction, תיאור: item, סכום: -amount, _owner: person.name }], total: 1,
      } })
    }
    await route.fallback()
  })
  const assertLatest = async () => {
    await expect(owner.getByRole('button', { pressed: true })).toHaveText(second.name)
    await expect(amount).toContainText('806.93')
    await expect(page.locator('.finance-income')).toContainText('935.07')
    await expect(categories).toContainText('806.93')
    await expect(feed.locator('.feed-row')).toContainText(second.item)
    await expect(page.locator('.finance-plot button[aria-pressed=true]')).toHaveAccessibleName(/806\.93.*935\.07/)
  }
  try {
    const firstDetails = page.waitForRequest(req => {
      const url = new URL(req.url())
      return url.pathname === '/api/charts/v2/month-overview'
        && url.searchParams.get('sessionId') === first.id && url.searchParams.get('month') === '10/2025'
    })
    await owner.getByRole('button', { name: first.name }).click()
    const delayed = await firstDetails
    await expect(amount).not.toContainText('13,725.00')
    await expect(categories).not.toContainText('6,811')
    await owner.getByRole('button', { name: second.name }).click()
    await assertLatest()
    gate.release()
    // A cancelled request has no response. Otherwise wait for the full body
    // and a paint before checking that a late success was actually ignored.
    await (await delayed.response())?.finished()
    await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
    await assertLatest()
  } finally {
    gate.release()
  }
  expect(await page.pageErrors()).toEqual([])
})

for (const failure of [503, 404, 'wrong month'] as const) {
  test(`month retry after ${failure} keeps the owner and renews only an expired scope`, async ({ page }) => {
    await openOverview(page)
    const amount = page.locator('.finance-main-amount')
    const categories = page.locator('.finance-categories')
    const feed = page.locator('.activity-pane .feed-row')
    const owner = page.getByRole('group', { name: 'סינון לפי בעלים' })
    await expect(amount).toContainText('13,725.00')

    const attempts: string[] = []
    const scopes: string[] = []
    await page.route('**/api/**', async route => {
      const req = route.request()
      const { pathname, searchParams } = new URL(req.url())
      if (pathname === '/api/session/scope') {
        scopes.push(req.postDataJSON().owner)
        return route.fulfill({ json: { session_id: 'scope-' + scopes.length } })
      }
      const sid = searchParams.get('sessionId') ?? ''
      if (searchParams.get('month') !== '07/2025') return route.fallback()
      if (pathname === '/api/transactions') {
        return route.fulfill({ json: { transactions: [{ ...transaction, תיאור: 'עסקה ' + sid }], total: 1 } })
      }
      if (pathname === '/api/charts/v2/month-overview') {
        attempts.push(sid)
        if (attempts.length === 1) {
          // Structurally valid HTTP 200, but for another month. A retry must
          // not replay this response from the GET cache.
          if (failure === 'wrong month') return route.fulfill({ json: {
            month: '06/2025', total_expenses: 10210.5, total_income: 18500, transaction_count: 1,
            categories: [{ name: 'אוכל', expenses: 10210.5, income: 0 }],
          } })
          return route.fulfill({ status: failure, json: { detail: 'unavailable' } })
        }
      }
      await route.fallback()
    })
    await owner.getByRole('button', { name: 'שלי' }).click()
    await expect(owner.getByRole('button', { name: 'שלי' })).toHaveAttribute('aria-pressed', 'true')
    const plot = page.getByRole('group', { name: 'בחירת חודש בתרשים' })
    await plot.getByRole('button', { name: /יולי 2025/ }).click()
    await expect(categories.getByRole('status')).toContainText('לא ניתן לטעון את פירוט החודש')
    await expect(categories.locator('.finance-rank')).toHaveCount(0)
    await expect(amount).not.toContainText(/13,725|10,210/)
    await expect(plot.getByRole('button', { pressed: true })).toHaveAccessibleName(/יולי 2025/)
    await expect(feed).toContainText('scope-1')
    await categories.getByRole('button', { name: 'נסו שוב' }).click()
    await expect(categories).toContainText('11,998.20')
    await expect(amount).toContainText('11,998.20')
    await expect(categories.getByRole('status')).toHaveCount(0)
    await expect(owner.getByRole('button', { pressed: true })).toHaveText('שלי')
    await expect(plot.getByRole('button', { pressed: true })).toHaveAccessibleName(/יולי 2025/)
    const expected = failure === 404 ? 'scope-2' : 'scope-1'
    await expect(feed).toContainText(expected)
    expect(attempts).toEqual(['scope-1', expected])
    expect(scopes).toEqual(failure === 404 ? ['שלי', 'שלי'] : ['שלי'])
    expect(await page.pageErrors()).toEqual([])
  })
}

test('wallet retry recovers from a 503 and reuses loaded cycles when browsing months', async ({ page }) => {
  const responses: number[] = []
  page.on('response', res => {
    if (new URL(res.url()).pathname === '/api/card-statements') responses.push(res.status())
  })
  const cycles = [12721, 15832].map((cents, index) => ({
    issuer: 'ישראכרט', owner: 'שלי', last_four: '1234', card: 1,
    billing_date: index ? '2025-10-02' : '2025-09-02',
    charges_cents: cents, credits_cents: 0, spending_cents: cents,
    rows: [{ day: '2025-08-05', amount_cents: -cents, included: true, merchant: 'חנות לדוגמה', category: 'אוכל' }],
  }))
  await openOverview(page)
  const wallet = page.locator('.wallet-pane')
  const retry = wallet.getByRole('button', { name: 'טעינה חוזרת של האשראי' })
  await expect(retry).toBeVisible()
  await page.route('**/api/card-statements*', route => route.fulfill({ json: { skipped: 0, pending: 0, cycles } }))
  await retry.click()
  await expect(wallet).toContainText('158.32')
  await expect(retry).toBeHidden()
  await page.getByRole('button', { name: 'חודש קודם עם נתונים' }).click()
  await expect(wallet).toContainText('127.21')
  await expect(wallet).not.toContainText('158.32')
  await expect(page.locator('.finance-main-amount')).toContainText('11,780.00')
  expect(responses).toEqual([503, 200])
  expect(await page.pageErrors()).toEqual([])
})

test('weekly spending renders during a delayed forecast and survives a malformed forecast response', async ({ page }) => {
  const gate = responseGate()
  let weeklyRequests = 0, forecastRequests = 0
  await openOverview(page)
  await page.route('**/api/analytics/*', async route => {
    const { pathname } = new URL(route.request().url())
    if (pathname.endsWith('/weekly-summary')) {
      weeklyRequests++
      return route.fulfill({ json: {
        this_week: { total: 217.41, count: 4, top_category: 'אוכל' },
        last_week: { total: 200, count: 3, top_category: 'אוכל' }, change_pct: 8.7,
      } })
    }
    if (pathname.endsWith('/spending-velocity')) return route.fulfill({ json: {
      daily_avg: 75, rolling_7day: 70, rolling_30day: 65, daily_data: [],
    } })
    if (pathname.endsWith('/forecast')) {
      forecastRequests++
      await gate.pending
      return route.fulfill({ json: {
        forecast_amount: 1250, confidence: 'low', trend_direction: 'stable', monthly_data: [],
        ...(forecastRequests === 1 ? {} : { avg_monthly: 1254.85 }),
      } })
    }
    await route.fallback()
  })
  try {
    await page.getByText('קצב הוצאות ותחזית', { exact: true }).click()
    const weeks = page.locator('.dashboard-weekly-row')
    await expect(weeks).toContainText('217.41')
    await expect(page.getByText('טוענים את נתוני התחזית…')).toBeVisible()
    gate.release()
    const retry = page.getByRole('button', { name: 'טעינה חוזרת של התחזית' })
    await expect(retry).toBeVisible()
    await expect(page.locator('main')).not.toContainText('NaN')
    await expect(weeks).toContainText('217.41')
    await retry.click()
    await expect(page.locator('.dashboard-premium-row')).toContainText('1,254.85')
    await expect(retry).toBeHidden()
    await expect(weeks).toContainText('217.41')
    expect({ weeklyRequests, forecastRequests }).toEqual({ weeklyRequests: 1, forecastRequests: 2 })
  } finally {
    gate.release()
  }
  expect(await page.pageErrors()).toEqual([])
})

test('activity retries an invalid amount without losing rows with a missing description', async ({ page }) => {
  await openOverview(page)
  const feed = page.locator('.activity-pane')
  await expect(feed.getByText(transaction.תיאור)).toBeVisible()
  let requests = 0
  await page.route('**/api/transactions?*', route => {
    requests++
    return route.fulfill({ json: {
      transactions: [
        { ...transaction, תיאור: null, סכום: requests === 1 ? null : 15.29 },
        { ...transaction, id: 2, תיאור: 'החזר לדוגמה', סכום: 21.05 },
      ], total: 2,
    } })
  })
  await feed.getByRole('button', { name: 'זיכויים', exact: true }).click()
  const retry = feed.getByRole('button', { name: 'נסו שוב' })
  await expect(retry).toBeVisible()
  await expect(feed).not.toContainText(transaction.תיאור)
  await expect(feed).not.toContainText('NaN')
  await retry.click()
  const rows = feed.locator('.feed-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('ללא תיאור')
  await expect(rows.first()).toContainText('15.29')
  await expect(rows.last()).toContainText('החזר לדוגמה')
  await expect(rows.last()).toContainText('21.05')
  await expect(retry).toBeHidden()
  expect(requests).toBe(2)
  expect(await page.pageErrors()).toEqual([])
})

test('a category present only in the selected month is filterable before analytics is opened', async ({ page }) => {
  let snapshots = 0
  page.on('request', req => {
    if (new URL(req.url()).pathname === '/api/charts/v2/category-snapshot') snapshots++
  })
  await openOverview(page)
  await expect(page.locator('.finance-main-amount')).toContainText('13,725')
  await page.route('**/api/charts/v2/month-overview?*', route => {
    const month = new URL(route.request().url()).searchParams.get('month')
    if (month !== '08/2025') return route.fallback()
    return route.fulfill({ json: {
      month, total_expenses: 10750, total_income: 19500, transaction_count: 2,
      categories: [{ name: 'סדנת דפוס', expenses: 10750, income: 0 }],
    } })
  })
  // September is already loaded for the October comparison. Exercise a cold month.
  await page.getByRole('group', { name: 'בחירת חודש בתרשים' }).getByRole('button', { name: /אוגוסט 2025/ }).click()
  await expect(page.locator('.finance-categories')).toContainText('סדנת דפוס')
  await page.getByText('סינון תצוגה', { exact: true }).click()
  await page.locator('.finance-filter button[aria-label="קטגוריה"]').click()
  const option = page.getByRole('option', { name: /סדנת דפוס/ })
  await expect(option).toHaveCount(1)
  const scope = page.waitForRequest(req => new URL(req.url()).pathname === '/api/session/scope')
  await option.click()
  expect((await scope).postDataJSON().category).toBe('סדנת דפוס')
  await expect(page.locator('.finance-main-amount')).toContainText('10,750')
  expect(snapshots).toBe(0)
  expect(await page.pageErrors()).toEqual([])
})
