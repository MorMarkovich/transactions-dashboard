import ActivityIcon from '../common/ActivityIcon'
import { useMemo, useState, useRef, useEffect, useCallback, memo } from 'react'
import { ChevronRight, ChevronLeft, Inbox, ArrowUpDown, Pencil } from 'lucide-react'
import type { Transaction } from '../../services/types'
import { formatDate, formatCurrency } from '../../utils/formatting'
import Button from '../ui/Button'
import './TransactionsTable.css'

interface TransactionsTableProps {
  transactions: Transaction[]
  total: number
  page: number
  pageSize: number
  sort?: LedgerSort
  onSort?: (sort: LedgerSort) => void
  onPageChange: (page: number) => void
  onRowClick?: (transaction: Transaction, edit?: boolean) => void
  showBillingDate?: boolean
}

// ─── Constants ─────────────────────────────────────────────────────────
const ROW_HEIGHT = 48
const OVERSCAN = 5

// ─── Memoized table row ───────────────────────────────────────────────
const TableRow = memo(function TableRow({
  tx,
  onClick,
  style,
  showBillingDate,
}: {
  tx: Transaction
  onClick?: (tx: Transaction, edit?: boolean) => void
  style?: React.CSSProperties
  showBillingDate?: boolean
}) {
  const amount = tx.סכום
  const amountColor = tx._is_refund ? 'var(--text-primary)' : amount > 0 ? 'var(--success)' : 'var(--text-primary)'

  return (
    <tr
      onClick={() => onClick?.(tx)}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={(e) => {
        if (!onClick || e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onClick(tx)
        }
      }}
      style={{ cursor: onClick ? 'pointer' : undefined, ...style }}
    >
      <td className="col-date">{formatDate(tx.תאריך)}</td>
      {showBillingDate && (
        <td className="col-date">
          {tx.תאריך_חיוב
            ? formatDate(tx.תאריך_חיוב)
            : <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>לא זמין</span>}
        </td>
      )}
      <td className="merchant-cell"><ActivityIcon category={tx.קטגוריה} name={tx.תיאור} bank={!!tx._settlement_status}/>{tx.תיאור}{tx._is_refund && <small className="transaction-refund-label">זיכוי</small>}<RowContext tx={tx}/></td>
      <td className="col-category">
        {tx.קטגוריה}
        {onClick && tx.id != null && (
          <button type="button" className="transaction-table-edit" aria-label={`שנה קטגוריה: ${tx.תיאור}`}
            onClick={event => { event.stopPropagation(); onClick(tx, true) }}>
            <Pencil size={14} aria-hidden="true" />
          </button>
        )}
      </td>
      <td className="col-notes">
        {tx.הערות ? (
          <span title={tx.הערות} aria-label="הערות קיימות">
            📝
          </span>
        ) : null}
      </td>
      <td
        className="col-amount"
        style={{
          color: amountColor,
        }}
      >
        {formatCurrency(amount, tx._is_refund)}
      </td>
    </tr>
  )
})

function RowContext({ tx }: { tx: Transaction }) {
  const status = tx._settlement_status
  const note = status === 'matched_import' ? 'חיוב בנק · נספר בפירוט בלבד'
    : status === 'unresolved' ? 'חיוב בנק · ממתין להתאמה ומחוץ להוצאות'
      : status === 'bank_only' ? 'חיוב בנק · נכלל ללא פירוט' : ''
  const context = [tx._owner === 'joint' ? 'משותף' : tx._owner, note].filter(Boolean).join(' · ')
  return context ? <small className="row-context">{context}</small> : null
}

const MobileTransactionCard = memo(function MobileTransactionCard({
  tx,
  onClick,
  showBillingDate,
}: {
  tx: Transaction
  onClick?: (tx: Transaction, edit?: boolean) => void
  showBillingDate?: boolean
}) {
  const amount = tx.סכום
  const amountColor = tx._is_refund ? 'var(--text-primary)' : amount > 0 ? 'var(--success)' : 'var(--text-primary)'

  return (
    <div className="transaction-mobile-card">
      <button type="button" className="transaction-mobile-detail" onClick={() => onClick?.(tx)}
        aria-disabled={!onClick} tabIndex={onClick ? 0 : -1}>
        <ActivityIcon category={tx.קטגוריה} name={tx.תיאור} bank={!!tx._settlement_status}/><div className="transaction-mobile-main">
          <div className="transaction-mobile-title-row">
            <span className="transaction-mobile-title">{tx.תיאור}</span>
            <span className="transaction-mobile-amount" style={{ color: amountColor }}>
              {formatCurrency(amount, tx._is_refund)}
            </span>
          </div>
          <RowContext tx={tx}/>
          <div className="transaction-mobile-meta">
            {tx._is_refund && <span>זיכוי</span>}
            <span>{formatDate(tx.תאריך)}</span>
            {showBillingDate && <>
              {tx.תאריך_חיוב?.slice(0,10) !== tx.תאריך?.slice(0,10) && <span> · {tx.תאריך_חיוב ? 'חיוב '+formatDate(tx.תאריך_חיוב) : 'תאריך חיוב לא זמין'}</span>}
            </>}
          </div>
        </div>
        <div className="transaction-mobile-footer">
          <span className="transaction-mobile-category">{tx.קטגוריה}</span>
          {tx.הערות && <span className="transaction-mobile-notes" title={tx.הערות}>הערות</span>}
        </div>
      </button>
      {onClick && tx.id != null && (
        <button type="button" className="transaction-table-edit transaction-mobile-edit" aria-label={`שנה קטגוריה: ${tx.תיאור}`} onClick={() => onClick(tx, true)}>
          <Pencil size={15} aria-hidden="true" />
        </button>
      )}
    </div>
  )
})

// ─── Sortable column header ───────────────────────────────────────────
type SortField = 'תאריך' | 'סכום' | 'קטגוריה' | 'תיאור'
type SortDir = 'asc' | 'desc'
export interface LedgerSort { sort_by: SortField; sort_order: SortDir }

// ─── Sort header component ────────────────────────────────────────────
function SortHeader({
  field,
  label,
  sortField,
  sortDir,
  onSort,
}: {
  field: SortField
  label: string
  sortField: SortField | null
  sortDir: SortDir
  onSort: (field: SortField) => void
}) {
  const ariaSort =
    sortField === field ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined
  return (
    <th scope="col" aria-sort={ariaSort}>
      <button
        type="button"
        onClick={() => onSort(field)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          background: 'none',
          border: 'none',
          padding: 0,
          font: 'inherit',
          color: 'inherit',
          cursor: 'pointer',
          userSelect: 'none',
        }}
      >
        {label}
        <ArrowUpDown
          size={12}
          style={{
            opacity: sortField === field ? 1 : 0.3,
            transform: sortField === field && sortDir === 'desc' ? 'scaleY(-1)' : undefined,
            transition: 'opacity 0.15s, transform 0.15s',
          }}
        />
      </button>
    </th>
  )
}

export default function TransactionsTable({
  transactions,
  total,
  page,
  pageSize,
  sort,
  onSort,
  onPageChange,
  onRowClick,
  showBillingDate,
}: TransactionsTableProps) {
  const totalPages = useMemo(
    () => Math.max(1, Math.ceil(total / pageSize)),
    [total, pageSize],
  )

  const canGoPrev = page > 1
  const canGoNext = page < totalPages

  // Local sort state
  const [localField, setSortField] = useState<SortField | null>(null)
  const [localDir, setSortDir] = useState<SortDir>('asc')
  const sortField = sort?.sort_by ?? localField
  const sortDir = sort?.sort_order ?? localDir

  // Virtual scroll state
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [containerHeight, setContainerHeight] = useState(500)

  useEffect(() => {
    const container = scrollContainerRef.current
    if (!container) return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerHeight(entry.contentRect.height)
      }
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    setScrollTop(e.currentTarget.scrollTop)
  }, [])

  // Client-side sort
  const sortedTransactions = useMemo(() => {
    if (onSort || !sortField) return transactions
    const sorted = [...transactions].sort((a, b) => {
      const valA = a[sortField]
      const valB = b[sortField]
      if (typeof valA === 'number' && typeof valB === 'number') {
        return sortDir === 'asc' ? valA - valB : valB - valA
      }
      const strA = String(valA ?? '')
      const strB = String(valB ?? '')
      return sortDir === 'asc' ? strA.localeCompare(strB, 'he') : strB.localeCompare(strA, 'he')
    })
    return sorted
  }, [transactions, sortField, sortDir, onSort])

  // Virtual scroll calculations
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN)
  const endIndex = Math.min(
    sortedTransactions.length,
    Math.ceil((scrollTop + containerHeight) / ROW_HEIGHT) + OVERSCAN,
  )
  const visibleTransactions = sortedTransactions.slice(startIndex, endIndex)
  const useVirtualScroll = sortedTransactions.length > 100

  const handleSort = useCallback((field: SortField) => {
    const next = sortField === field && sortDir === 'asc' ? 'desc' : 'asc'
    if (onSort) onSort({ sort_by: field, sort_order: next })
    else {
      setSortField(field)
      setSortDir(next)
    }
  }, [sortField, sortDir, onSort])

  if (transactions.length === 0 && total === 0) {
    return (
      <div
        style={{
          textAlign: 'center',
          padding: 'var(--space-2xl) var(--space-lg)',
        }}
      >
        <Inbox
          size={48}
          style={{
            color: 'var(--text-muted)',
            marginBottom: 'var(--space-md)',
          }}
        />
        <p
          style={{
            color: 'var(--text-secondary)',
            fontSize: '1.1rem',
            fontWeight: 500,
          }}
        >
          לא נמצאו עסקאות
        </p>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem' }}>
          נסו לשנות את הסינון או לטעון קובץ חדש
        </p>
      </div>
    )
  }

  return (
    <div>
      <div className="transactions-mobile-sort" aria-label="מיון עסקאות">
        <Button
          variant={sortField === 'תאריך' ? 'primary' : 'secondary'}
          size="sm"
          icon={<ArrowUpDown size={14} />}
          onClick={() => handleSort('תאריך')}
        >
          תאריך
          {sortField === 'תאריך' ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
        </Button>
        <Button
          variant={sortField === 'סכום' ? 'primary' : 'secondary'}
          size="sm"
          icon={<ArrowUpDown size={14} />}
          onClick={() => handleSort('סכום')}
        >
          סכום
          {sortField === 'סכום' ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
        </Button>
        <Button
          variant={sortField === 'קטגוריה' ? 'primary' : 'secondary'}
          size="sm"
          icon={<ArrowUpDown size={14} />}
          onClick={() => handleSort('קטגוריה')}
        >
          קטגוריה
          {sortField === 'קטגוריה' ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
        </Button>
      </div>

      <div className="transactions-mobile-list" aria-label="רשימת עסקאות">
        {sortedTransactions.map((tx, index) => (
          <MobileTransactionCard
            key={`${tx.תאריך}-${tx.תיאור}-${index}`}
            tx={tx}
            onClick={onRowClick}
            showBillingDate={showBillingDate}
          />
        ))}
      </div>

      <div className="table-card">
      <div
        ref={scrollContainerRef}
        className="table-scroll transactions-desktop-table-wrap"
        onScroll={useVirtualScroll ? handleScroll : undefined}
        style={useVirtualScroll ? { maxHeight: '600px', overflow: 'auto' } : undefined}
      >
        <table
          className="transactions-table"
          role="table"
          aria-label="טבלת עסקאות"
        >
          <thead>
            <tr>
              <SortHeader field="תאריך" label="תאריך עסקה" sortField={sortField} sortDir={sortDir} onSort={handleSort} />
              {showBillingDate && (
                <th scope="col" style={{ cursor: 'default', userSelect: 'none' }}>תאריך חיוב</th>
              )}
              <SortHeader field="תיאור" label="תיאור" sortField={sortField} sortDir={sortDir} onSort={handleSort} />
              <SortHeader field="קטגוריה" label="קטגוריה" sortField={sortField} sortDir={sortDir} onSort={handleSort} />
              <th scope="col">הערות</th>
              <SortHeader field="סכום" label="סכום" sortField={sortField} sortDir={sortDir} onSort={handleSort} />
            </tr>
          </thead>

          <tbody>
            {useVirtualScroll ? (
              <>
                {startIndex > 0 && (
                  <tr style={{ height: startIndex * ROW_HEIGHT }} aria-hidden="true">
                    <td colSpan={showBillingDate ? 6 : 5} style={{ padding: 0, border: 'none' }} />
                  </tr>
                )}
                {visibleTransactions.map((tx, i) => (
                  <TableRow
                    key={`${tx.תאריך}-${tx.תיאור}-${startIndex + i}`}
                    tx={tx}
                    onClick={onRowClick}
                    showBillingDate={showBillingDate}
                    style={{ height: ROW_HEIGHT }}
                  />
                ))}
                {endIndex < sortedTransactions.length && (
                  <tr
                    style={{ height: (sortedTransactions.length - endIndex) * ROW_HEIGHT }}
                    aria-hidden="true"
                  >
                    <td colSpan={showBillingDate ? 6 : 5} style={{ padding: 0, border: 'none' }} />
                  </tr>
                )}
              </>
            ) : (
              sortedTransactions.map((tx, index) => (
                <TableRow
                  key={`${tx.תאריך}-${tx.תיאור}-${index}`}
                  tx={tx}
                  onClick={onRowClick}
                  showBillingDate={showBillingDate}
                />
              ))
            )}
          </tbody>
        </table>
      </div>
      </div>

      {/* Pagination */}
      <div
        className="transactions-pagination"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: 'var(--space-md) var(--space-sm)',
          flexWrap: 'wrap',
          gap: 'var(--space-sm)',
        }}
      >
        <span
          style={{
            fontSize: '0.875rem',
            color: 'var(--text-secondary)',
            fontWeight: 500,
          }}
        >
          סה&quot;כ {total.toLocaleString('he-IL')} עסקאות
        </span>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-sm)',
          }}
        >
          <Button
            variant="secondary"
            size="sm"
            icon={<ChevronRight size={16} />}
            disabled={!canGoPrev}
            onClick={() => onPageChange(page - 1)}
            aria-label="עמוד קודם"
          >
            הקודם
          </Button>

          <span
            style={{
              fontSize: '0.875rem',
              color: 'var(--text-primary)',
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              minWidth: '100px',
              textAlign: 'center',
            }}
          >
            עמוד {page} מתוך {totalPages}
          </span>

          <Button
            variant="secondary"
            size="sm"
            icon={<ChevronLeft size={16} />}
            disabled={!canGoNext}
            onClick={() => onPageChange(page + 1)}
            aria-label="עמוד הבא"
          >
            הבא
          </Button>
        </div>
      </div>
    </div>
  )
}
