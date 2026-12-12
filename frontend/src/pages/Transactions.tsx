import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { Receipt, Hash, DollarSign, Calculator, TrendingDown, TrendingUp, ArrowDownRight, ArrowUpRight, BarChart3, ChevronDown } from 'lucide-react'
import TransactionsTable, { type LedgerSort } from '../components/table/TransactionsTable'
import TransactionDrawer from '../components/table/TransactionDrawer'
import AdvancedFilters from '../components/table/AdvancedFilters'
import EmptyState from '../components/common/EmptyState'
import MultiSelect from '../components/ui/MultiSelect'
import { joinActiveFilters } from '../utils/categoryFilters'
import Select from '../components/ui/Select'
import OwnerSwitch from '../components/common/OwnerSwitch'
import PageHeader from '../components/common/PageHeader'
import WorkspaceMetrics from '../components/common/WorkspaceMetrics'
import Skeleton from '../components/ui/Skeleton'
import { transactionsApi } from '../services/api'
import { useCategoryColor } from '../hooks/useCategoryColor'
import { formatCurrency, formatNumber, formatPercent, formatDate } from '../utils/formatting'
import { formatMonthLabel } from '../utils/monthComparison'
import { get_icon } from '../utils/constants'
import { useDashboardFilters } from '../context/FilterContext'
import type { Transaction, TransactionFilters, TransactionResponse } from '../services/types'

// ---------------------------------------------------------------------------
// Date chip configuration
// ---------------------------------------------------------------------------
interface DateChip {
  label: string
  key: string
  getRange: () => { startDate?: string; endDate?: string }
}

function toISODate(d: Date): string {
  // Local calendar date: toISOString() is UTC and shifts Israeli users one
  // day back (month/week chips started on the previous day; "today" showed
  // yesterday between midnight and 02:00 IST).
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const DATE_CHIPS: DateChip[] = [
  {
    label: 'הכל',
    key: 'all',
    getRange: () => ({}),
  },
  {
    label: 'היום',
    key: 'today',
    getRange: () => {
      const today = toISODate(new Date())
      return { startDate: today, endDate: today }
    },
  },
  {
    label: 'השבוע',
    key: 'week',
    getRange: () => {
      const now = new Date()
      const dayOfWeek = now.getDay()
      const start = new Date(now)
      start.setDate(now.getDate() - dayOfWeek)
      return { startDate: toISODate(start), endDate: toISODate(now) }
    },
  },
  {
    label: 'החודש',
    key: 'month',
    getRange: () => {
      const now = new Date()
      const start = new Date(now.getFullYear(), now.getMonth(), 1)
      return { startDate: toISODate(start), endDate: toISODate(now) }
    },
  },
  {
    label: '3 חודשים',
    key: '3months',
    getRange: () => {
      const now = new Date()
      const start = new Date(now.getFullYear(), now.getMonth() - 3, now.getDate())
      return { startDate: toISODate(start), endDate: toISODate(now) }
    },
  },
]

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
type LedgerKind = NonNullable<TransactionFilters['ledger_kind']>

export default function Transactions() {
  const [searchParams, setSearchParams] = useSearchParams()
  const { owner } = useDashboardFilters()
  const [kind,setKind] = useState<LedgerKind>('all')
  const {key, state} = useLocation()
  const entry = state?.ledgerEntry ?? key
  const month = searchParams.get('month')
  const basis = searchParams.get('date_type')
  if (month !== null && (!/^(0[1-9]|1[0-2])\/\d{4}$/.test(month) || (basis !== null && basis !== 'billing' && basis !== 'transaction'))) {
    return <p role="alert">החודש או סוג התאריך בקישור אינם תקינים. <button type="button" onClick={() => {
      const next = new URLSearchParams(searchParams)
      next.delete('month')
      next.delete('date_type')
      setSearchParams(next, {replace:true})
    }}>הצגת כל החודשים</button></p>
  }

  // New links restore their own filters. A date chip clears the month inside
  // the current entry so its range survives the URL change.
  const scope = JSON.stringify([searchParams.get('session_id'), owner, entry])
  return <TransactionsView key={scope} entry={entry} kind={kind} setKind={setKind}/>
}

function TransactionsView({entry,kind,setKind}: {entry:string;kind:LedgerKind;setKind:(kind:LedgerKind)=>void}) {
  const [searchParams, setSearchParams] = useSearchParams()
  const categoryColor = useCategoryColor()
  const sessionId = searchParams.get('session_id')
  const month = searchParams.get('month')
  const monthBasis = searchParams.get('date_type') === 'billing' ? 'billing' : 'transaction'
  const { category, subcategories, setCategory, setSubcategories, clearFilters, owner } = useDashboardFilters()

  // Data state
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [total, setTotal] = useState(0)
  const [serverTotalAmount, setServerTotalAmount] = useState(0)
  const [serverAvg, setServerAvg] = useState(0)
  const [expenseCount, setExpenseCount] = useState(0)
  const [incomeCount, setIncomeCount] = useState(0)
  const [spendingPartial, setSpendingPartial] = useState(false)
  const [totalExpenses, setTotalExpenses] = useState(0)
  const [totalIncome, setTotalIncome] = useState(0)
  const [medianTransaction, setMedianTransaction] = useState(0)
  const [maxTransaction, setMaxTransaction] = useState<{ description: string; amount: number } | null>(null)
  const [minTransaction, setMinTransaction] = useState<{ description: string; amount: number } | null>(null)
  const [categoryBreakdown, setCategoryBreakdown] = useState<{ name: string; total: number; count: number; percent: number }[]>([])
  const [dateFrom, setDateFrom] = useState<string | null>(null)
  const [dateTo, setDateTo] = useState<string | null>(null)
  const [owners, setOwners] = useState<string[]>([])
  const [loadError, setLoadError] = useState(false)
  const [categories, setCategories] = useState<string[]>([])
  const [subcategoryMap, setSubcategoryMap] = useState<Record<string, string[]>>({})

  // Filter / pagination state
  // The view (page, filters, date chip) survives leaving and re-entering the
  // page: it is kept per session in sessionStorage.
  const viewKey = `tx-view:v1:${sessionId || ''}${month ? `:${monthBasis}:${month}` : ''}${owner ? `:owner=${encodeURIComponent(owner)}` : ''}`
  const [saved] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem(viewKey) || 'null') as {
        page?: number
        filters?: Record<string, unknown>
        chip?: string
      } | null
    } catch {
      return null
    }
  })
  const [page, setPage] = useState(saved?.page && saved.page > 0 ? saved.page : 1)
  const [pageSize] = useState(50)
  const [filters, setFilters] = useState<{
    search?: string
    category?: string
    startDate?: string
    endDate?: string
    minAmount?: number
    maxAmount?: number
  }>(category ? { category } : ((saved?.filters as object) ?? {}))

  const activeCategory = category || filters.category || ''
  const [initialFilters] = useState(filters)
  const changeCategory = (value: string) => {
    setCategory(value)
    setFilters(prev => ({ ...prev, category: value || undefined }))
    setPage(1)
  }

  // Date chip state
  const [dateChipSelection, setDateChipSelection] = useState(saved?.chip || 'all')
  const activeDateChip = DATE_CHIPS.find(chip => {
    if (chip.key !== dateChipSelection || (month && chip.key === 'all')) return false
    const range = chip.getRange()
    return range.startDate === filters.startDate && range.endDate === filters.endDate
  })?.key ?? (!month && !filters.startDate && !filters.endDate ? 'all' : null)

  useEffect(() => {
    try {
      sessionStorage.setItem(viewKey, JSON.stringify({ page, filters, chip: activeDateChip }))
    } catch {
      // storage unavailable - view just won't persist
    }
  }, [viewKey, page, filters, activeDateChip])

  // Drawer state
  const [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [startEditing, setStartEditing] = useState(false)
  const [classificationRevision, setClassificationRevision] = useState(0)
  const reloadAfterClassification = useCallback(() => setClassificationRevision(value => value + 1), [])

  // UI state
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

  const [sort,setSort] = useState<LedgerSort>()
  const [settlements,setSettlements] = useState<TransactionResponse['settlements']>()
  const apiFilters = useMemo(() => ({
    hide_salary: true,
    ...sort,
    ...(kind !== 'all' && { ledger_kind:kind }),
    ...(month && { month, date_type: monthBasis }),
    category: category || filters.category,
    search: filters.search,
    start_date: filters.startDate,
    end_date: filters.endDate,
    min_amount: filters.minAmount,
    max_amount: filters.maxAmount,
  } satisfies TransactionFilters), [category, filters, month, monthBasis, kind, sort])

  // ---- Effect 1: fetch categories once on sessionId change ----------------
  useEffect(() => {
    if (!sessionId) return

    const controller = new AbortController()

    transactionsApi.getOwners?.(sessionId, controller.signal)
      .then(names => { if (!controller.signal.aborted) setOwners(names) })
      .catch(() => { if (!controller.signal.aborted) setOwners([]) })
    transactionsApi
      .getCategories(sessionId, controller.signal)
      .then(setCategories)
      .catch((err: unknown) => {
        if ((err instanceof DOMException && err.name === 'AbortError') || (err as { name?: string })?.name === 'CanceledError') return
        if (typeof err === 'object' && err !== null && 'name' in err && (err as { name: string }).name === 'CanceledError') return
        console.error('Error loading categories:', err)
      })

    return () => controller.abort()
  }, [sessionId, classificationRevision])

  useEffect(() => {
    if (!sessionId) return
    const controller = new AbortController()
    transactionsApi.getCategoryCatalog(controller.signal, sessionId)
      .then((catalog) => setSubcategoryMap(Object.fromEntries(
        Object.entries(catalog.subcategories).map(([parent, values]) => [parent, values.map((item) => item.name)]),
      )))
      .catch(() => setSubcategoryMap({}))
    return () => controller.abort()
  }, [sessionId, classificationRevision])

  // Skip the first run: on mount the restored view (saved page + filters)
  // must survive; only an actual category CHANGE resets the page.
  const categoryFirstRun = useRef(true)
  useEffect(() => {
    if (categoryFirstRun.current) {
      categoryFirstRun.current = false
      return
    }
    setFilters((previous) => ({ ...previous, category: category || undefined }))
    setPage(1)
  }, [category])

  // A subcategory change shrinks the result set; without a reset a high page
  // slices past the end and renders an empty table with an impossible pager.
  const subcategoriesFirstRun = useRef(true)
  useEffect(() => {
    if (subcategoriesFirstRun.current) {
      subcategoriesFirstRun.current = false
      return
    }
    setPage(1)
  }, [subcategories, owner])

  // ---- Effect 2: fetch transactions on sessionId, filters, page change ----
  useEffect(() => {
    if (!sessionId) return

    const controller = new AbortController()

    const fetchTransactions = async () => {
      setLoading(true)
      setLoadError(false)

      try {
        const scopedId = await transactionsApi.scopeSession(sessionId, owner, controller.signal, category, subcategories)
        if (controller.signal.aborted) return
        const response = await transactionsApi.getTransactions(
          scopedId,
          { ...apiFilters, page, page_size: pageSize },
          controller.signal,
        )
        if (controller.signal.aborted) return
        setTransactions(response.transactions)
        setTotal(response.total)
        setSettlements(response.settlements)
        setServerTotalAmount(response.total_amount ?? 0)
        setServerAvg(response.avg_transaction ?? 0)
        setExpenseCount(response.expense_count ?? 0)
        setIncomeCount(response.income_count ?? 0)
        setSpendingPartial(response.spending_partial === true)
        setTotalExpenses(response.total_expenses ?? 0)
        setTotalIncome(response.total_income ?? 0)
        setMedianTransaction(response.median_transaction ?? 0)
        setMaxTransaction(response.max_transaction ?? null)
        setMinTransaction(response.min_transaction ?? null)
        setCategoryBreakdown(response.category_breakdown ?? [])
        setDateFrom(response.date_from ?? null)
        setDateTo(response.date_to ?? null)
      } catch (err: unknown) {
        // Only our cleanup can safely discard a cancellation. Otherwise the
        // previous rows would be relabeled as the newly requested filter.
        if (controller.signal.aborted) return
        setTotal(0)
        setTransactions([])
        setLoadError(true)
        console.error('Error loading transactions:', err)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    fetchTransactions()

    return () => controller.abort()
  }, [sessionId, apiFilters, page, pageSize, category, subcategories, owner, classificationRevision])

  // ---- Computed stats -------------------------------------------------------
  const stats = useMemo(() => ({
    count: total,
    totalAmount: serverTotalAmount,
    avg: serverAvg,
    expenseCount,
    incomeCount,
    totalExpenses,
    totalIncome,
    medianTransaction,
  }), [total, serverTotalAmount, serverAvg, expenseCount, incomeCount, totalExpenses, totalIncome, medianTransaction])

  // Clamp when the filtered total shrinks below the current page (data edited
  // between page turns, filters arriving from another screen, ...).
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  useEffect(() => {
    if (total > 0 && page > totalPages) setPage(totalPages)
  }, [total, totalPages, page])

  // ---- Handlers -----------------------------------------------------------

  const clearDashboardMonth = useCallback(() => {
    if (!month) return
    setSearchParams(current => {
      const next = new URLSearchParams(current)
      next.delete('month')
      next.delete('date_type')
      return next
    }, { replace: true, state: { ledgerEntry: entry } })
    setPage(1)
  }, [entry, month, setSearchParams])

  const handleFilterChange = useCallback(
    (newFilters: { search?: string; category?: string; startDate?: string; endDate?: string; minAmount?: number; maxAmount?: number }) => {
      setFilters({ ...newFilters, category: activeCategory || undefined })
      setPage(1)
      if (newFilters.startDate || newFilters.endDate) clearDashboardMonth()
    },
    [clearDashboardMonth, activeCategory],
  )

  const handleDateChipClick = useCallback(
    (chip: DateChip) => {
      setDateChipSelection(chip.key)
      const range = chip.getRange()
      setFilters((prev) => ({
        ...prev,
        startDate: range.startDate,
        endDate: range.endDate,
      }))
      setPage(1)
      clearDashboardMonth()
    },
    [clearDashboardMonth],
  )

  const handlePageChange = useCallback((newPage: number) => {
    setPage(newPage)
  }, [])

  const handleUpdateTransaction = useCallback(
    (updated: Transaction) => {
      setTransactions((prev) =>
        prev.map((tx) => (tx.id !== undefined && tx.id === updated.id ? updated : tx)),
      )
      setSelectedTransaction((current) => current?.id === updated.id ? updated : current)
    },
    [],
  )

  const handleExport = useCallback(async () => {
    if (!sessionId) return

    setExporting(true)
    setExportError(null)
    try {
      const scopedId = await transactionsApi.scopeSession(sessionId, owner, undefined, category, subcategories)
      const blob = await transactionsApi.exportTransactions(scopedId, apiFilters)

      const url = window.URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'transactions.xlsx'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000)
    } catch (err) {
      console.error('Error exporting:', err)
      setExportError('הייצוא לאקסל נכשל. נסו שוב.')
    } finally {
      setExporting(false)
    }
  }, [sessionId, apiFilters, category, subcategories, owner])

  // ---- No session: empty state --------------------------------------------
  if (!sessionId) {
    return (
      <EmptyState
        icon={'\u{1F4CB}'}
        title={'\u05E8\u05E9\u05D9\u05DE\u05EA \u05E2\u05E1\u05E7\u05D0\u05D5\u05EA'}
        text={'\u05D4\u05E2\u05DC\u05D4 \u05E7\u05D5\u05D1\u05E5 \u05DB\u05D3\u05D9 \u05DC\u05E6\u05E4\u05D5\u05EA \u05D1\u05E2\u05E1\u05E7\u05D0\u05D5\u05EA'}
      />
    )
  }

  // ---- Render -------------------------------------------------------------
  return (
    <div className="transactions-page">
      <PageHeader
        title="עסקאות"
        actions={<OwnerSwitch owners={owners} />}
        icon={Receipt}
      />
      {month && (
        <div className="active-filter-banner">
          <span><strong>{formatMonthLabel(month)}</strong> · {monthBasis === 'billing' ? 'לפי תאריך חיוב' : 'לפי תאריך עסקה'}</span>
          <button type="button" className="filter-clear-button" onClick={clearDashboardMonth}>הצגת כל החודשים</button>
        </div>
      )}


      <div className="ledger-controls">
        <AdvancedFilters
          initial={initialFilters}
          value={filters}
          onFilterChange={handleFilterChange}
          onExport={handleExport}
          categories={categories}
          loading={loading || total === 0}
          exporting={exporting}
          showCategory={false}
        />
        {exportError && <p role="alert" style={{ color: 'var(--danger)' }}>{exportError}</p>}

        <details className="ledger-extra" open={Boolean(category || filters.category || subcategories.length || filters.startDate || filters.endDate)}>
          <summary>קטגוריות וטווח תאריכים</summary>
        <section className="dashboard-filter-bar" aria-label="סינון קטגוריות">
          <div className="dashboard-filter-heading">
            <div>
              <strong>סינון קטגוריות</strong>
            </div>
            {(Boolean(activeCategory) || subcategories.length > 0) && <button type="button" className="filter-clear-button" onClick={() => {
              clearFilters()
              setFilters(prev => ({ ...prev, category: undefined }))
              setPage(1)
            }}>נקה הכל</button>}
          </div>
          <div className="dashboard-filter-fields">
            <label>
              <span>קטגוריה</span>
              <Select ariaLabel="קטגוריה" options={[{ value: '', label: 'כל הקטגוריות' }, ...categories.map((item) => ({ value: item, label: `${get_icon(item)} ${item}` }))]} value={activeCategory} onChange={changeCategory} />
            </label>
            <label>
              <span>תת-קטגוריה</span>
              <MultiSelect options={subcategoryMap[activeCategory] ?? []} value={subcategories} onChange={setSubcategories} placeholder="כל תתי-הקטגוריות" ariaLabel="בחירת מספר תתי-קטגוריות" disabled={!activeCategory} />
            </label>
          </div>
          {(Boolean(activeCategory) || subcategories.length > 0) && <div className="active-filter-summary">מציג: {joinActiveFilters(activeCategory, subcategories)}</div>}
        </section>

        {/* ── Quick Date Filter Chips ───────────────────────────────────── */}
        <div className="filter-chips date-chips" role="group" aria-label="טווח תאריכים מהיר">
          {DATE_CHIPS.map((chip) => (
            <button
              type="button"
              key={chip.key}
              aria-pressed={activeDateChip === chip.key}
              className={`filter-chip${activeDateChip === chip.key ? ' active' : ''}`}
              onClick={() => handleDateChipClick(chip)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </details>
      </div>
      {!loading && total > 0 && (
        <WorkspaceMetrics label="סיכום עסקאות בסינון" metrics={kind === 'settlements' ? [
          { label: 'מספר חיובים', value: formatNumber(stats.count), icon: Hash },
          { label: 'סך חיובי האשראי בבנק', value: settlements ? formatCurrency((settlements.matched_import_cents + settlements.unresolved_cents + settlements.bank_only_cents) / 100) : '—', icon: TrendingDown },
          { label: 'מתוכם נכללו בהוצאות', value: formatCurrency(stats.totalExpenses), icon: Receipt },
        ] : kind === 'refunds' ? [
          { label: 'מספר זיכויים', value: formatNumber(stats.count), icon: Hash },
          { label: 'סך זיכויים', value: formatCurrency(Math.abs(stats.totalExpenses)), icon: TrendingUp, tone: 'positive' },
        ] : [
          { label: 'סה"כ עסקאות', value: formatNumber(stats.count), icon: Hash },
          { label: spendingPartial ? 'הוצאות (סיכום חלקי)' : 'הוצאות', value: formatCurrency(stats.totalExpenses), icon: TrendingDown, tone: 'negative', detail: `${formatNumber(stats.expenseCount)} עסקאות` },
          { label: 'הכנסות ללא שכר', value: formatCurrency(stats.totalIncome), icon: TrendingUp, tone: 'positive', detail: `${formatNumber(stats.incomeCount)} עסקאות` },
        ]} />
      )}
      <section className="ledger-kind">
        <h2 className="section-header-v2">רשימת עסקאות</h2>
        <div className="view-pills" role="group" aria-label="סוג תנועה">
          {([['all','כל התנועות'],['spending','נכלל בהוצאות'],['refunds','זיכויים'],['settlements','חיובי אשראי בבנק']] as const).map(([value,label])=>
            <button key={value} aria-pressed={kind===value} onClick={()=>{setPage(1);setKind(value)}}>{label}</button>)}
        </div>
      </section>
      {kind==='settlements' && <p className="ledger-hint">חיובי האשראי שנקלטו בעו״ש. בסיכום ההוצאות נכללים רק חיובים ללא פירוט חלופי.</p>}
      {kind==='spending' && <p className="ledger-hint">חיובים בניכוי זיכויים לפי כללי ההוצאות של הסקירה.</p>}

      {loadError ? <p role="alert">לא ניתן לטעון את העסקאות בסינון הזה. <button type="button" onClick={reloadAfterClassification}>נסו שוב</button></p> : loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: 'var(--space-md)' }}>
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} variant="rectangular" height={48} />
          ))}
        </div>
      ) : (
        <TransactionsTable
          transactions={transactions}
          total={total}
          page={total > 0 ? Math.min(page, totalPages) : page}
          pageSize={pageSize}
          onPageChange={handlePageChange}
          sort={sort}
          onSort={next => { setSort(next); setPage(1) }}
          onRowClick={(tx, edit) => {
            setSelectedTransaction(tx)
            setStartEditing(!!edit)
            setDrawerOpen(true)
          }}
          showBillingDate={transactions.some((tx) => !!tx.תאריך_חיוב)}
        />
      )}

      {total > 0 && kind !== 'refunds' && kind !== 'settlements' && (
        <details className="tx-analysis">
          <summary>
            <BarChart3 size={17} aria-hidden="true" />
            סיכום וניתוח לפי קטגוריה
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          {loading ? <Skeleton variant="rectangular" height={100} /> : (
            <>
              <WorkspaceMetrics label="ניתוח הוצאות" metrics={[
                { label: 'ממוצע להוצאה', value: stats.expenseCount > 0 ? formatCurrency(stats.avg) : '—', icon: Calculator },
                { label: 'חציון הוצאה', value: stats.expenseCount > 0 ? formatCurrency(stats.medianTransaction) : '—', icon: DollarSign },
                { label: 'סכום כולל (מוחלט)', value: formatCurrency(stats.totalAmount), icon: Hash },
              ]} />

              {/* ── Extremes + Date Range ─────────────────────────────────────── */}
              {(maxTransaction || minTransaction || dateFrom) && (
                <div className="glass-card" style={{ padding: '16px 20px', marginBottom: 'var(--space-md)', display: 'flex', flexWrap: 'wrap', gap: '24px', alignItems: 'center', fontSize: '0.8125rem' }}>
                  {maxTransaction && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <ArrowUpRight size={16} style={{ color: 'var(--danger)' }} />
                      <span style={{ color: 'var(--text-secondary)' }}>הוצאה גבוהה:</span>
                      <span style={{ fontWeight: 700, color: 'var(--danger)' }}>{formatCurrency(maxTransaction.amount)}</span>
                      <span style={{ color: 'var(--text-muted)', maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-block' }}>
                        ({maxTransaction.description})
                      </span>
                    </div>
                  )}
                  {minTransaction && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <ArrowDownRight size={16} style={{ color: 'var(--success)' }} />
                      <span style={{ color: 'var(--text-secondary)' }}>הוצאה נמוכה:</span>
                      <span style={{ fontWeight: 700, color: 'var(--success)' }}>{formatCurrency(minTransaction.amount)}</span>
                      <span style={{ color: 'var(--text-muted)', maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-block' }}>
                        ({minTransaction.description})
                      </span>
                    </div>
                  )}
                  {dateFrom && dateTo && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginRight: 'auto' }}>
                      <span style={{ color: 'var(--text-muted)' }}>טווח:</span>
                      <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{formatDate(dateFrom)} — {formatDate(dateTo)}</span>
                    </div>
                  )}
                </div>
              )}

              {/* ── Category Breakdown ────────────────────────────────────────── */}
              {categoryBreakdown.length > 0 && (
                <div style={{ marginBottom: 'var(--space-md)' }}>
                  <div className="section-header-v2" style={{ marginBottom: '8px' }}>
                    <BarChart3 size={18} />
                    <span>פירוט לפי קטגוריה</span>
                  </div>
                  <div className="glass-card" style={{ padding: '16px', overflowX: 'auto' }}>
                    <table className="mobile-stack-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8125rem' }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--border-color)' }}>
                          <th style={catThStyle}>קטגוריה</th>
                          <th style={catThStyle}>עסקאות</th>
                          <th style={catThStyle}>סה"כ</th>
                          <th style={catThStyle}>אחוז</th>
                          <th style={{ ...catThStyle, width: '35%' }}>חלק יחסי</th>
                        </tr>
                      </thead>
                      <tbody>
                        {categoryBreakdown.map((cat, idx) => (
                          <tr key={cat.name} style={{ borderBottom: idx < categoryBreakdown.length - 1 ? '1px solid var(--border-color)' : 'none' }}>
                            <td data-label="קטגוריה" style={catTdStyle}>
                              <span style={{ marginLeft: '6px' }}>{get_icon(cat.name)}</span>
                              {cat.name}
                            </td>
                            <td data-label="עסקאות" style={{ ...catTdStyle, fontVariantNumeric: 'tabular-nums', textAlign: 'center' }}>
                              {formatNumber(cat.count)}
                            </td>
                            <td data-label={'סה"כ'} style={{ ...catTdStyle, fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: 'var(--danger)', direction: 'ltr', textAlign: 'center' }}>
                              {formatCurrency(cat.total)}
                            </td>
                            <td data-label="אחוז" style={{ ...catTdStyle, fontVariantNumeric: 'tabular-nums', textAlign: 'center' }}>
                              {formatPercent(cat.percent)}
                            </td>
                            <td data-label="חלק יחסי" style={catTdStyle}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <div style={{ flex: 1, height: '6px', borderRadius: '3px', background: 'var(--border-color)', overflow: 'hidden' }}>
                                  <div style={{
                                    width: `${cat.percent}%`,
                                    height: '100%',
                                    borderRadius: '3px',
                                    background: categoryColor(cat.name),
                                    transition: 'width 0.3s ease',
                                  }} />
                                </div>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </details>
      )}

      <TransactionDrawer
        transaction={selectedTransaction}
        isOpen={drawerOpen}
        onClose={() => { setDrawerOpen(false); setSelectedTransaction(null) }}
        sessionId={sessionId}
        owner={owner}
        onUpdateTransaction={handleUpdateTransaction}
        onClassificationChanged={reloadAfterClassification}
        startEditing={startEditing}
      />
    </div>
  )
}

const catThStyle: React.CSSProperties = {
  padding: '10px 12px',
  textAlign: 'right',
  fontWeight: 600,
  color: 'var(--text-secondary)',
  fontSize: '0.75rem',
  whiteSpace: 'nowrap',
}

const catTdStyle: React.CSSProperties = {
  padding: '10px 12px',
  color: 'var(--text-primary)',
  fontSize: '0.8125rem',
                         }
