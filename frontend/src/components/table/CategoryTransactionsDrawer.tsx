import { isGenericBitTransaction } from '../../utils/bitTransactions'
import { useEffect, useCallback, useRef, useState, useMemo } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, ArrowUpDown, Calendar, Check, Edit2, Tag, Lock, StickyNote, CheckSquare, Search } from 'lucide-react'
import { formatCurrency, formatDate } from '../../utils/formatting'
import { get_icon, ASSIGNABLE_CATEGORIES, get_subcategory_icon } from '../../utils/constants'
import type { Transaction } from '../../services/types'
import { pushOverlay, removeOverlay, isTopOverlay, lockBodyScroll, unlockBodyScroll } from '../../lib/overlayStack'

interface CategoryTransactionsDrawerProps {
  isOpen: boolean
  onClose: () => void
  category: string
  month: string
  transactions: Transaction[]
  total: number
  loading?: boolean
  error?: boolean
  onRetry?: () => void
  onTransactionClick?: (transaction: Transaction) => void
  availableCategories?: string[]
  /**
   * Called when the user saves a new category for a transaction.
   * The parent is responsible for: (1) calling /api/transactions/category
   * to update the in-memory session, (2) persisting the merchant→category
   * rule to Supabase, and (3) refreshing dashboard data.
   * If undefined, the edit UI is hidden.
   */
  onCategoryChange?: (tx: Transaction, newCategory: string, onlyThis?: boolean) => Promise<void>
  /** Subcategory names available for the current category (seeded ∪ in-use). */
  subcategoryOptions?: string[]
  /**
   * Called when the user saves a subcategory for a transaction. The parent
   * updates the in-memory session (/api/transactions/subcategory), persists the
   * merchant→{category, subcategory} rule, and refreshes. If undefined, the
   * subcategory edit UI is hidden.
   */
  onSubcategoryChange?: (tx: Transaction, newSubcategory: string, onlyThis?: boolean) => Promise<void>
  /**
   * Full parent→subcategory-names map, so when the user picks a NEW category
   * in the editor, the subcategory chips switch to that category's list and
   * both can be saved together.
   */
  subcategoryCatalog?: Record<string, string[]>
  /** Saves a free-text note on the transaction (persisted via fingerprint). */
  onSaveNote?: (tx: Transaction, note: string) => Promise<void>
  /**
   * Moves several selected transactions to one category (+ optional
   * subcategory) at once. Enables the multi-select UI when provided.
   */
  onBulkCategoryChange?: (
    txs: Transaction[],
    category: string,
    subcategory: string | null,
    onlyThis: boolean,
  ) => Promise<void>
}

export default function CategoryTransactionsDrawer({
  isOpen,
  onClose,
  category,
  month,
  transactions,
  total,
  loading,
  error,
  onRetry,
  onTransactionClick,
  availableCategories = [],
  onCategoryChange,
  subcategoryOptions = [],
  onSubcategoryChange,
  subcategoryCatalog = {},
  onSaveNote,
  onBulkCategoryChange,
}: CategoryTransactionsDrawerProps) {
  const [sortAsc, setSortAsc] = useState(true)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [savingId, setSavingId] = useState<number | null>(null)
  const [customCategory, setCustomCategory] = useState('')
  const [customSubcategory, setCustomSubcategory] = useState('')
  // "אל תשנה סיווג של עסקאות דומות": when checked, the edit applies to THIS
  // transaction only (a pinned override) — no merchant-wide rule is created.
  const [onlyThis, setOnlyThis] = useState(false)
  // Staged edits: everything is picked first (category, subcategory, note)
  // and applied together with one שמור — so a category and its subcategory
  // can be set in the same breath.
  const [pendingCat, setPendingCat] = useState<string | null>(null)
  const [pendingSub, setPendingSub] = useState<string | undefined>(undefined)
  const [noteValue, setNoteValue] = useState('')
  const [editError, setEditError] = useState(false)
  const [bulkError, setBulkError] = useState(false)
  // Multi-select mode: pick several transactions, move them together.
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set())
  const [bulkCat, setBulkCat] = useState<string | null>(null)
  const [bulkSub, setBulkSub] = useState('')
  const [bulkOnlyThis, setBulkOnlyThis] = useState(false)
  const bulkHasGenericBit = transactions.some(tx => tx.id != null && selectedIds.has(tx.id) && isGenericBitTransaction(tx))
  const [bulkSaving, setBulkSaving] = useState(false)
  const [transactionQuery, setTransactionQuery] = useState('')
  const [classificationQuery, setClassificationQuery] = useState('')
  const [customCatReservedError, setCustomCatReservedError] = useState(false)

  const overlayIdRef = useRef<string | null>(null)
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === 'Escape' && overlayIdRef.current && isTopOverlay(overlayIdRef.current)) onClose()
    },
    [onClose],
  )

  useEffect(() => {
    if (!isOpen) return
    const id = pushOverlay()
    overlayIdRef.current = id
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      removeOverlay(id)
      overlayIdRef.current = null
    }
  }, [isOpen, handleKeyDown])

  // Keyboard modal: move focus in, keep Tab inside, restore focus on close.
  useEffect(() => {
    if (!isOpen) return
    const opener = document.activeElement as HTMLElement | null
    const outside = Array.from(document.querySelectorAll<HTMLElement>('.orbit-topbar, .mobile-bottom-nav'))
    const previous = outside.map((el) => el.inert)
    outside.forEach((el) => { el.inert = true })
    const getDrawer = () => document.querySelector<HTMLElement>('.category-transactions-drawer')
    const focusable = () => {
      const d = getDrawer()
      if (!d) return [] as HTMLElement[]
      return Array.from(d.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')).filter((el) => el.getClientRects().length > 0)
    }
    const t = window.setTimeout(() => {
      const d = getDrawer()
      const target = d?.querySelector<HTMLElement>('button[aria-label="סגור"]') ?? focusable()[0] ?? d
      target?.focus()
    }, 60)
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      if (overlayIdRef.current && !isTopOverlay(overlayIdRef.current)) return
      const d = getDrawer()
      const items = focusable()
      if (!d || items.length === 0) { event.preventDefault(); d?.focus(); return }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (event.shiftKey && (active === first || !d.contains(active))) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (active === last || !d.contains(active))) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', trap)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('keydown', trap)
      outside.forEach((el, i) => { el.inert = previous[i] })
      if (opener?.isConnected) opener.focus()
    }
  }, [isOpen])

  // Lock page scroll behind the drawer so touch scrolling never moves the page.
  // Ref-counted via the overlay stack: an overlay closing above this drawer
  // must not release the lock.
  useEffect(() => {
    if (!isOpen) return
    lockBodyScroll()
    return () => unlockBodyScroll()
  }, [isOpen])

  // Reset edit state when drawer closes or category changes.
  useEffect(() => {
    setEditingId(null)
    setSavingId(null)
    setCustomCategory('')
    setCustomSubcategory('')
    setOnlyThis(false)
    setSelectMode(false)
    setSelectedIds(new Set())
    setBulkCat(null)
    setBulkSub('')
    setBulkOnlyThis(false)
    setTransactionQuery('')
    setClassificationQuery('')
  }, [isOpen, category])

  const toggleSelected = useCallback((id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const handleBulkSave = useCallback(async () => {
    if (!onBulkCategoryChange || !bulkCat || selectedIds.size === 0) return
    const txs = transactions.filter((t) => t.id != null && selectedIds.has(t.id))
    if (!txs.length) return
    setBulkSaving(true)
    setBulkError(false)
    try {
      await onBulkCategoryChange(txs, bulkCat, bulkSub.trim() || null, bulkOnlyThis || bulkHasGenericBit)
      setSelectMode(false)
      setSelectedIds(new Set())
      setBulkCat(null)
      setBulkSub('')
      setBulkOnlyThis(false)
    } catch {
      setBulkError(true)
    } finally {
      setBulkSaving(false)
    }
  }, [onBulkCategoryChange, bulkCat, bulkSub, bulkOnlyThis, bulkHasGenericBit, selectedIds, transactions])

  // Fresh editor state per row: pin toggle from the row's current state, no
  // staged changes, note prefilled. Deliberately NOT keyed on `transactions`
  // so a background refresh can't wipe a note mid-typing.
  useEffect(() => {
    setEditError(false)
    setPendingCat(null)
    setPendingSub(undefined)
    setCustomCategory('')
    setCustomSubcategory('')
    setClassificationQuery('')
    setCustomCatReservedError(false)
    if (editingId == null) { setOnlyThis(false); setNoteValue(''); return }
    const tx = transactions.find((t) => t.id === editingId)
    setOnlyThis(!!tx?._locked)
    setNoteValue(tx?.הערות ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId])

  const categoryOptions = useMemo(() => {
    return Array.from(new Set([...availableCategories, ...ASSIGNABLE_CATEGORIES, category]))
      .filter((cat) => cat && cat.trim() && cat !== 'אחר') // אחר = chart bucket, not assignable
      .sort((a, b) => a.localeCompare(b, 'he'))
  }, [availableCategories, category])

  // Subcategories the user can pick: those seeded for this category plus any
  // already in use on the loaded transactions.
  const subOptions = useMemo(() => {
    const inUse = transactions
      .map((t) => (t.קטגוריה_משנה ?? '').trim())
      .filter(Boolean)
    return Array.from(new Set([...subcategoryOptions, ...inUse]))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'he'))
  }, [subcategoryOptions, transactions])

  const visibleTransactions = useMemo(() => {
    const q = transactionQuery.trim().toLocaleLowerCase('he')
    if (!q) return transactions
    return transactions.filter((tx) => [tx.תיאור, tx.קטגוריה, tx.קטגוריה_משנה, tx.הערות]
      .some((value) => String(value ?? '').toLocaleLowerCase('he').includes(q)))
  }, [transactions, transactionQuery])

  // Group visible transactions by subcategory (empty group last), each group sorted by
  // amount per the current sort direction.
  const groups = useMemo(() => {
    const bySub = new Map<string, Transaction[]>()
    for (const tx of visibleTransactions) {
      const sub = (tx.קטגוריה_משנה ?? '').trim()
      const arr = bySub.get(sub)
      if (arr) arr.push(tx)
      else bySub.set(sub, [tx])
    }
    const sortFn = (a: Transaction, b: Transaction) => {
      const d = Math.abs(a.סכום) - Math.abs(b.סכום)
      return sortAsc ? d : -d
    }
    const named = [...bySub.entries()]
      .filter(([sub]) => sub)
      .sort((a, b) => a[0].localeCompare(b[0], 'he'))
    const empty = bySub.get('') ? [['', bySub.get('')!] as [string, Transaction[]]] : []
    return [...named, ...empty].map(([sub, items]) => ({
      sub,
      total: items.reduce((sum, tx) => sum - tx.סכום, 0),
      items: [...items].sort(sortFn),
    }))
  }, [visibleTransactions, sortAsc])

  const hasSubGroups = groups.some((g) => g.sub)

  // Apply every staged change in one go: category first (so the subcategory
  // is persisted under the right parent), then subcategory, then the note.
  const handleSaveAll = useCallback(
    async (tx: Transaction) => {
      if (tx.id == null) return
      const curCat = (tx.קטגוריה ?? category).trim()
      const curSub = (tx.קטגוריה_משנה ?? '').trim()
      const curNote = (tx.הערות ?? '').trim()
      const nextCat = (pendingCat ?? curCat).trim()
      const nextSub = pendingSub === undefined ? curSub : pendingSub.trim()
      const nextNote = noteValue.trim()
      const catChanged = !!nextCat && (nextCat !== curCat || (editError && pendingCat !== null))
      const subChanged = nextSub !== curSub || (editError && pendingSub !== undefined)
      const noteChanged = nextNote !== curNote
      const pinChanged = !isGenericBitTransaction(tx) && onlyThis !== !!tx._locked
      if (!catChanged && !subChanged && !noteChanged && !pinChanged) {
        setEditingId(null)
        return
      }
      setSavingId(tx.id)
      try {
        if (pinChanged && !catChanged && !subChanged) {
          // Pin-toggle only: pin exactly the current {category, subcategory}
          // (the subcategory pin path preserves the sub; the category pin path
          // would clear it). Unpin goes through a same-category normal edit —
          // which deletes the override — then re-asserts the subrule so the
          // merchant's subcategory rule isn't nulled by the category write.
          if (onlyThis) {
            if (onSubcategoryChange) await onSubcategoryChange(tx, curSub, true)
            else if (onCategoryChange) await onCategoryChange(tx, curCat, true)
          } else if (onCategoryChange) {
            await onCategoryChange(tx, curCat, false)
            if (curSub && onSubcategoryChange) await onSubcategoryChange(tx, curSub, false)
          }
        } else {
          if (catChanged && onCategoryChange) await onCategoryChange(tx, nextCat, onlyThis)
          if (subChanged && onSubcategoryChange) await onSubcategoryChange(tx, nextSub, onlyThis)
        }
        if (noteChanged && onSaveNote) await onSaveNote(tx, nextNote)
        setEditingId(null)
        setEditError(false)
      } catch {
        setEditError(true)
      } finally {
        setSavingId(null)
      }
    },
    [category, pendingCat, pendingSub, noteValue, onlyThis, editError, onCategoryChange, onSubcategoryChange, onSaveNote],
  )

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0, 0, 0, 0.4)',
              backdropFilter: 'blur(4px)',
              WebkitBackdropFilter: 'blur(4px)',
              zIndex: 99998,
            }}
          />

          {/* Drawer */}
          <motion.div
            className="category-transactions-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={`עסקאות בקטגוריה ${category}`}
            tabIndex={-1}
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 300 }}
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              bottom: 0,
              width: '100%',
              maxWidth: '480px',
              zIndex: 99999,
              background: 'var(--glass-bg-hover)',
              backdropFilter: 'blur(24px)',
              WebkitBackdropFilter: 'blur(24px)',
              borderRight: '1px solid var(--glass-border)',
              boxShadow: 'var(--elevation-4)',
              direction: 'rtl',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            {/* Header */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '16px 20px',
                borderBottom: '1px solid var(--glass-border)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span style={{ fontSize: '1.25rem' }}>{get_icon(category)}</span>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {category}
                  </h3>
                  <p style={{ margin: '2px 0 0', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    {month || 'כל התקופה'} · {loading ? 'טוען…' : transactions.length === 1 ? 'עסקה אחת' : `${transactions.length} עסקאות`}
                  </p>
                </div>
              </div>
              <button
                onClick={onClose}
                aria-label="סגור"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 40,
                  height: 40,
                  borderRadius: 8,
                  border: 'none',
                  background: 'var(--glass-bg)',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                }}
              >
                <X size={16} />
              </button>
            </div>

            {/* Total hero */}
            <div
              style={{
                padding: '16px 20px',
                borderBottom: '1px solid var(--glass-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-muted)' }}>סך הוצאות</p>
                <p
                  style={{
                    margin: '4px 0 0',
                    fontSize: '1.5rem',
                    fontWeight: 800,
                    fontFamily: 'var(--font-mono)',
                    color: 'var(--danger)',
                    direction: 'ltr',
                  }}
                >
                  {loading ? '…' : formatCurrency(total)}
                </p>
              </div>
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              {onBulkCategoryChange && (
                <button
                  onClick={() => {
                    setSelectMode((p) => !p)
                    setSelectedIds(new Set())
                    setBulkCat(null)
                    setBulkSub('')
                    setEditingId(null)
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '6px 12px',
                    borderRadius: 'var(--radius-full)',
                    border: selectMode ? '1px solid var(--accent)' : '1px solid var(--border)',
                    background: selectMode ? 'var(--accent-muted)' : 'var(--glass-bg)',
                    color: selectMode ? 'var(--accent)' : 'var(--text-secondary)',
                    cursor: 'pointer',
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    fontFamily: 'var(--font-family)',
                  }}
                >
                  <CheckSquare size={12} />
                  {selectMode ? 'ביטול בחירה' : 'בחירה מרובה'}
                </button>
              )}
              <button
                onClick={() => setSortAsc((p) => !p)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 12px',
                  borderRadius: 'var(--radius-full)',
                  border: '1px solid var(--border)',
                  background: 'var(--glass-bg)',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  fontFamily: 'var(--font-family)',
                }}
              >
                <ArrowUpDown size={12} />
                {sortAsc ? 'מהנמוך לגבוה' : 'מהגבוה לנמוך'}
              </button>
              </div>
            </div>

            <div style={{ padding: '12px 16px 0' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 11px', border: '1px solid var(--glass-border)', borderRadius: 'var(--radius-md)', background: 'var(--bg-primary)' }}>
                <Search size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                <input
                  value={transactionQuery}
                  onChange={(event) => setTransactionQuery(event.target.value)}
                  placeholder={category === 'שונות' ? 'חיפוש עסקה לסיווג' : 'חיפוש עסקה או קטגוריה'}
                  aria-label="חיפוש עסקאות לסיווג"
                  style={{ flex: 1, minWidth: 0, border: 0, outline: 0, background: 'transparent', color: 'var(--text-primary)', fontFamily: 'var(--font-family)', fontSize: '0.8rem' }}
                />
                {transactionQuery && <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>{visibleTransactions.length} תוצאות</span>}
              </label>
            </div>

            {/* Transaction list */}
            <div
              style={{
                flex: 1,
                overflowY: 'auto',
                overscrollBehavior: 'contain',
                padding: '12px 16px',
              }}
            >
              {loading ? (
                <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)' }}>
                  טוען...
                </div>
              ) : error ? (
                <div role="alert" style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)' }}>
                  <div style={{ marginBottom: 12 }}>לא הצלחנו לטעון את העסקאות</div>
                  {onRetry && <button type="button" onClick={onRetry} style={{ minHeight: 44, padding: '0 20px', borderRadius: 999, border: '1px solid var(--accent)', background: 'transparent', color: 'var(--accent)', fontWeight: 700, fontFamily: 'inherit' }}>נסו שוב</button>}
                </div>
              ) : visibleTransactions.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)' }}>
                  {transactionQuery ? 'לא נמצאו עסקאות לחיפוש הזה' : 'אין עסקאות'}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {groups.map((group) => (
                    <div key={group.sub || '__none__'} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {hasSubGroups && (
                        <h3 className="category-subtotal">
                          <span><span aria-hidden="true">{group.sub ? get_subcategory_icon(group.sub) : '•'}</span>{' '}
                            {group.sub || 'ללא תת־קטגוריה'} <small>· {group.items.length}</small>
                          </span>
                          <span>סה״כ <bdi>{formatCurrency(group.total)}</bdi></span>
                        </h3>
                      )}
                      {group.items.map((tx, i) => {
                    const Info = onTransactionClick && !selectMode ? 'button' : 'div'
                    const isEditing = editingId === tx.id
                    const isSaving = savingId === tx.id
                    const canEdit = !!onCategoryChange && tx.id != null
                    const isSelected = tx.id != null && selectedIds.has(tx.id)
                    return (
                      <div
                        key={`${tx.תאריך}-${tx.תיאור}-${i}`}
                        onClick={selectMode && tx.id != null ? () => toggleSelected(tx.id!) : undefined}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          padding: '8px 12px',
                          background: isSelected ? 'var(--accent-muted)' : 'var(--glass-bg)',
                          borderRadius: 'var(--radius-md, 8px)',
                          border: isSelected ? '1px solid var(--accent)' : '1px solid var(--glass-border)',
                          gap: '8px',
                          cursor: selectMode ? 'pointer' : undefined,
                          userSelect: selectMode ? 'none' : undefined,
                        }}
                      >
                        <div
                          className="category-transaction-main"
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '12px',
                          }}
                        >
                          {selectMode && (
                            <span
                              aria-hidden
                              style={{
                                width: 18,
                                height: 18,
                                borderRadius: 5,
                                flexShrink: 0,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                border: isSelected ? '1px solid var(--accent)' : '1px solid var(--glass-border)',
                                background: isSelected ? 'var(--accent)' : 'transparent',
                                color: 'var(--on-accent, #fff)',
                              }}
                            >
                              {isSelected && <Check size={12} />}
                            </span>
                          )}
                          <Info
                            className="category-transaction-info"
                            type={Info === 'button' ? 'button' : undefined}
                            onClick={Info === 'button' ? () => onTransactionClick?.(tx) : undefined}
                          >
                            <span
                              style={{
                                margin: 0,
                                fontSize: '0.8125rem',
                                fontWeight: 600,
                                color: 'var(--text-primary)',
                                display: 'block',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {tx.תיאור}
                            </span>
                            {tx.הערות && (
                              <span
                                style={{
                                  margin: '2px 0 0',
                                  fontSize: '0.75rem',
                                  color: 'var(--text-muted)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {tx.הערות}
                              </span>
                            )}
                            <span style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px', flexWrap: 'wrap' }}>
                              <Calendar size={10} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                              <span style={{ fontSize: '0.6875rem', color: 'var(--text-muted)' }}>
                                {formatDate(tx.תאריך)}
                              </span>
                              {tx._locked && (
                                <span
                                  title="עסקה נעולה — הסיווג ידני ולא ישתנה אוטומטית"
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    fontSize: '0.625rem',
                                    padding: '1px 7px',
                                    borderRadius: 'var(--radius-full)',
                                    background: 'var(--accent-muted)',
                                    border: '1px solid var(--accent)',
                                    color: 'var(--accent)',
                                  }}
                                >
                                  <Lock size={9} />
                                  נעול
                                </span>
                              )}
                              {(tx.קטגוריה_משנה ?? '').trim() && (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    fontSize: '0.625rem',
                                    padding: '1px 7px',
                                    borderRadius: 'var(--radius-full)',
                                    background: 'var(--glass-bg)',
                                    border: '1px solid var(--glass-border)',
                                    color: 'var(--text-secondary)',
                                  }}
                                >
                                  <span>{get_subcategory_icon((tx.קטגוריה_משנה ?? '').trim())}</span>
                                  {(tx.קטגוריה_משנה ?? '').trim()}
                                </span>
                              )}
                            </span>
                          </Info>
                          <div className="category-transaction-actions" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                            <span
                              style={{
                                fontSize: '0.8125rem',
                                fontWeight: 700,
                                fontFamily: 'var(--font-mono)',
                                color: 'var(--danger)',
                                direction: 'ltr',
                              }}
                            >
                              {tx._is_refund && <small>זיכוי </small>}
                              {formatCurrency(tx.סכום, tx._is_refund)}
                            </span>
                            {canEdit && !selectMode && (
                              <button
                                className="category-change-btn"
                                onClick={() => setEditingId(isEditing ? null : tx.id ?? null)}
                                aria-label={`${isEditing ? 'בטל עריכה' : 'ערוך קטגוריה'}: ${tx.תיאור ?? ''} ${tx.תאריך ?? ''}`.trim()}
                                disabled={isSaving}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  height: 26,
                                  borderRadius: 'var(--radius-full)',
                                  border: '1px solid var(--glass-border)',
                                  background: isEditing ? 'var(--accent)' : 'var(--bg-elevated)',
                                  color: isEditing ? 'var(--on-accent, #fff)' : 'var(--accent)',
                                  cursor: isSaving ? 'wait' : 'pointer',
                                  flexShrink: 0,
                                  gap: '4px',
                                  padding: '0 9px',
                                  fontSize: '0.6875rem',
                                  fontWeight: 700,
                                  fontFamily: 'var(--font-family)',
                                }}
                              >
                                <Edit2 size={12} />
                                <span>{isEditing ? 'בטל' : 'שנה קטגוריה'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                        {isEditing && canEdit && (() => {
                          const curCat = (tx.קטגוריה ?? category).trim()
                          const effCat = (pendingCat ?? curCat).trim()
                          const curSub = (tx.קטגוריה_משנה ?? '').trim()
                          // A staged NEW category means the old subcategory no
                          // longer applies — show nothing selected until the
                          // user picks one (the save clears/derives it anyway).
                          const effSub = pendingSub === undefined
                            ? (effCat !== curCat ? '' : curSub)
                            : pendingSub
                          const effSubOptions = Array.from(new Set([
                            ...(subcategoryCatalog[effCat] ?? []),
                            ...(effCat === category ? subOptions : []),
                          ])).filter(Boolean).sort((a, b) => a.localeCompare(b, 'he'))
                          const dirty = editError ||
                            effCat !== curCat
                            || effSub !== curSub
                            || noteValue.trim() !== (tx.הערות ?? '').trim()
                            || (!isGenericBitTransaction(tx) && onlyThis !== !!tx._locked)
                          return (
                          <div
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              gap: '4px',
                              paddingTop: '8px',
                              borderTop: '1px solid var(--glass-border)',
                            }}
                          >
                            <label
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '7px',
                                width: '100%',
                                marginBottom: '6px',
                                padding: '7px 10px',
                                borderRadius: 'var(--radius-md, 8px)',
                                border: onlyThis ? '1px solid var(--accent)' : '1px dashed var(--glass-border)',
                                background: onlyThis ? 'var(--accent-muted)' : 'transparent',
                                cursor: 'pointer',
                                fontSize: '0.6875rem',
                                fontWeight: 600,
                                color: onlyThis ? 'var(--accent)' : 'var(--text-secondary)',
                                fontFamily: 'var(--font-family)',
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={onlyThis || isGenericBitTransaction(tx)}
                                onChange={(e) => setOnlyThis(e.target.checked)}
                                disabled={isSaving || isGenericBitTransaction(tx)}
                                style={{ accentColor: 'var(--accent)', margin: 0, flexShrink: 0 }}
                              />
                              <Lock size={11} style={{ flexShrink: 0 }} />
                              <span>
                                אל תשנה סיווג של עסקאות דומות — השינוי יחול רק על העסקה הזו
                              </span>
                            </label>
                            <form
                              onSubmit={(e) => {
                                e.preventDefault()
                                const name = customCategory.trim()
                                if (!name) return
                                // 'אחר' is the chart-legend bucket — never assignable.
                                if (name === 'אחר') {
                                  setCustomCatReservedError(true)
                                  return
                                }
                                setCustomCatReservedError(false)
                                setPendingCat(name)
                                setPendingSub(undefined)
                                setCustomCategory('')
                              }}
                              style={{ display: 'flex', gap: '6px', width: '100%', marginBottom: '4px' }}
                            >
                              <input
                                value={customCategory}
                                onChange={(e) => setCustomCategory(e.target.value)}
                                placeholder="שם קטגוריה חדשה"
                                disabled={isSaving}
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  border: '1px solid var(--glass-border)',
                                  borderRadius: 'var(--radius-sm)',
                                  padding: '6px 8px',
                                  fontSize: '0.75rem',
                                  background: 'var(--bg-primary)',
                                  color: 'var(--text-primary)',
                                  fontFamily: 'var(--font-family)',
                                  outline: 'none',
                                }}
                              />
                              <button
                                type="submit"
                                disabled={isSaving || !customCategory.trim()}
                                style={{
                                  border: '1px solid var(--accent)',
                                  borderRadius: 'var(--radius-sm)',
                                  background: customCategory.trim() ? 'var(--accent)' : 'transparent',
                                  color: customCategory.trim() ? 'var(--on-accent, #fff)' : 'var(--text-muted)',
                                  padding: '0 10px',
                                  fontSize: '0.75rem',
                                  fontWeight: 700,
                                  cursor: isSaving || !customCategory.trim() ? 'not-allowed' : 'pointer',
                                  fontFamily: 'var(--font-family)',
                                }}
                              >
                                בחר
                              </button>
                            </form>
                            {customCatReservedError && (
                              <p role="alert" style={{ width: '100%', margin: '0 0 4px', color: 'var(--danger)', fontSize: '0.6875rem' }}>
                                ״אחר״ שמורה לסיכום בגרפים — בחרו שם אחר לקטגוריה
                              </p>
                            )}
                            <label style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', marginBottom: 4, padding: '7px 9px', border: '1px solid var(--glass-border)', borderRadius: 'var(--radius-sm)', background: 'var(--bg-primary)' }}>
                              <Search size={13} style={{ color: 'var(--text-muted)' }} />
                              <input value={classificationQuery} onChange={(event) => setClassificationQuery(event.target.value)} placeholder="חיפוש קטגוריה או תת-קטגוריה" aria-label="חיפוש קטגוריות ותתי קטגוריות" style={{ flex: 1, minWidth: 0, border: 0, outline: 0, background: 'transparent', color: 'var(--text-primary)', fontFamily: 'var(--font-family)', fontSize: '0.75rem' }} />
                            </label>
                            {categoryOptions.filter((cat) => !classificationQuery.trim() || cat.toLocaleLowerCase('he').includes(classificationQuery.trim().toLocaleLowerCase('he')) || (subcategoryCatalog[cat] ?? []).some((sub) => sub.toLocaleLowerCase('he').includes(classificationQuery.trim().toLocaleLowerCase('he')))).map((cat) => {
                              const selected = cat === effCat
                              return (
                                <button
                                  key={cat}
                                  onClick={() => {
                                    setPendingCat(cat === curCat ? null : cat)
                                    // A different parent means the old
                                    // subcategory no longer applies.
                                    setPendingSub(undefined)
                                  }}
                                  disabled={isSaving}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    padding: '4px 8px',
                                    fontSize: '0.6875rem',
                                    borderRadius: 'var(--radius-full)',
                                    border: selected ? '1px solid var(--accent)' : '1px solid var(--glass-border)',
                                    background: selected ? 'var(--accent-muted)' : 'var(--glass-bg)',
                                    color: selected ? 'var(--accent)' : 'var(--text-secondary)',
                                    cursor: isSaving ? 'wait' : 'pointer',
                                    fontFamily: 'var(--font-family)',
                                  }}
                                >
                                  <span>{get_icon(cat)}</span>
                                  <span>{cat}</span>
                                  {selected && <Check size={10} />}
                                </button>
                              )
                            })}
                            {onSubcategoryChange && (
                              <div style={{ width: '100%', marginTop: '8px', paddingTop: '8px', borderTop: '1px dashed var(--glass-border)' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 6, fontSize: '0.6875rem', color: 'var(--text-muted)', fontWeight: 700 }}>
                                  <Tag size={11} /> תת-קטגוריה {effCat !== curCat ? `של ${effCat}` : ''}
                                </div>
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault()
                                    if (customSubcategory.trim()) {
                                      setPendingSub(customSubcategory.trim())
                                      setCustomSubcategory('')
                                    }
                                  }}
                                  style={{ display: 'flex', gap: '6px', width: '100%', marginBottom: '6px' }}
                                >
                                  <input
                                    value={customSubcategory}
                                    onChange={(e) => setCustomSubcategory(e.target.value)}
                                    placeholder="שם תת-קטגוריה חדשה"
                                    disabled={isSaving}
                                    style={{
                                      flex: 1, minWidth: 0, border: '1px solid var(--glass-border)',
                                      borderRadius: 'var(--radius-sm)', padding: '6px 8px', fontSize: '0.75rem',
                                      background: 'var(--bg-primary)', color: 'var(--text-primary)',
                                      fontFamily: 'var(--font-family)', outline: 'none',
                                    }}
                                  />
                                  <button
                                    type="submit"
                                    disabled={isSaving || !customSubcategory.trim()}
                                    style={{
                                      border: '1px solid var(--accent)', borderRadius: 'var(--radius-sm)',
                                      background: customSubcategory.trim() ? 'var(--accent)' : 'transparent',
                                      color: customSubcategory.trim() ? 'var(--on-accent, #fff)' : 'var(--text-muted)',
                                      padding: '0 10px', fontSize: '0.75rem', fontWeight: 700,
                                      cursor: isSaving || !customSubcategory.trim() ? 'not-allowed' : 'pointer',
                                      fontFamily: 'var(--font-family)',
                                    }}
                                  >
                                    בחר
                                  </button>
                                </form>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                                  {!!effSub && (
                                    <button
                                      onClick={() => setPendingSub('')}
                                      disabled={isSaving}
                                      style={{
                                        padding: '4px 8px', fontSize: '0.6875rem', borderRadius: 'var(--radius-full)',
                                        border: '1px solid var(--glass-border)', background: 'var(--glass-bg)',
                                        color: 'var(--text-muted)', cursor: isSaving ? 'wait' : 'pointer',
                                        fontFamily: 'var(--font-family)',
                                      }}
                                    >
                                      נקה תת-קטגוריה
                                    </button>
                                  )}
                                  {Array.from(new Set([...effSubOptions, ...(effSub ? [effSub] : [])])).filter((sub) => !classificationQuery.trim() || sub.toLocaleLowerCase('he').includes(classificationQuery.trim().toLocaleLowerCase('he'))).map((sub) => {
                                    const selected = sub === effSub
                                    return (
                                      <button
                                        key={sub}
                                        onClick={() => setPendingSub(sub === effSub ? undefined : sub)}
                                        disabled={isSaving}
                                        style={{
                                          display: 'inline-flex', alignItems: 'center', gap: '4px',
                                          padding: '4px 8px', fontSize: '0.6875rem', borderRadius: 'var(--radius-full)',
                                          border: selected ? '1px solid var(--accent)' : '1px solid var(--glass-border)',
                                          background: selected ? 'var(--accent-muted)' : 'var(--glass-bg)',
                                          color: selected ? 'var(--accent)' : 'var(--text-secondary)',
                                          cursor: isSaving ? 'wait' : 'pointer', fontFamily: 'var(--font-family)',
                                        }}
                                      >
                                        <span>{get_subcategory_icon(sub)}</span>
                                        <span>{sub}</span>
                                        {selected && <Check size={10} />}
                                      </button>
                                    )
                                  })}
                                </div>
                              </div>
                            )}
                            {editError && <p role="alert" style={{ width: '100%', color: 'var(--danger)' }}>לא הצלחנו לשמור את השינוי. לחצו שוב על שמירה כדי לנסות מחדש.</p>}
                            {onSaveNote && (
                              <div style={{ width: '100%', marginTop: '8px', paddingTop: '8px', borderTop: '1px dashed var(--glass-border)' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 6, fontSize: '0.6875rem', color: 'var(--text-muted)', fontWeight: 700 }}>
                                  <StickyNote size={11} /> הערה
                                </div>
                                <textarea
                                  value={noteValue}
                                  onChange={(e) => setNoteValue(e.target.value)}
                                  placeholder="על מה הייתה העסקה? ההערה נשמרת ותוצג כאן בעתיד"
                                  rows={2}
                                  disabled={isSaving}
                                  style={{
                                    width: '100%', resize: 'vertical',
                                    border: '1px solid var(--glass-border)',
                                    borderRadius: 'var(--radius-sm)', padding: '6px 8px',
                                    fontSize: '0.75rem', background: 'var(--bg-primary)',
                                    color: 'var(--text-primary)', fontFamily: 'var(--font-family)',
                                    outline: 'none',
                                  }}
                                />
                              </div>
                            )}
                            <div style={{ width: '100%', display: 'flex', justifyContent: 'flex-start', marginTop: '8px' }}>
                              <button
                                onClick={() => handleSaveAll(tx)}
                                disabled={isSaving || !dirty}
                                style={{
                                  padding: '7px 18px',
                                  borderRadius: 'var(--radius-full)',
                                  border: 'none',
                                  background: dirty ? 'var(--accent)' : 'var(--glass-bg)',
                                  color: dirty ? 'var(--on-accent, #fff)' : 'var(--text-muted)',
                                  fontSize: '0.8125rem',
                                  fontWeight: 700,
                                  cursor: isSaving || !dirty ? 'not-allowed' : 'pointer',
                                  fontFamily: 'var(--font-family)',
                                }}
                              >
                                {isSaving ? 'שומר…' : 'שמור שינויים'}
                              </button>
                            </div>
                          </div>
                          )
                        })()}
                      </div>
                    )
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Bulk-move bar: pick a category (+ optional subcategory) for
                every selected transaction, with the same pin semantics. */}
            {selectMode && (
              <div
                style={{
                  borderTop: '1px solid var(--glass-border)',
                  padding: '10px 16px 12px',
                  background: 'var(--glass-bg-hover)',
                  maxHeight: '48%',
                  overflowY: 'auto',
                  flexShrink: 0,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {selectedIds.size === 0
                      ? 'סמנו עסקאות ברשימה'
                      : selectedIds.size === 1 ? 'עסקה אחת נבחרה' : `${selectedIds.size} עסקאות נבחרו`}
                  </span>
                  {selectedIds.size > 0 && (
                    <button
                      onClick={() => setSelectedIds(new Set())}
                      style={{
                        border: 'none', background: 'transparent', color: 'var(--text-muted)',
                        fontSize: '0.6875rem', cursor: 'pointer', fontFamily: 'var(--font-family)',
                      }}
                    >
                      נקה סימון
                    </button>
                  )}
                </div>
                {selectedIds.size > 0 && (
                  <>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: 8 }}>
                      {categoryOptions.map((cat) => {
                        const selected = cat === bulkCat
                        return (
                          <button
                            key={cat}
                            onClick={() => { setBulkCat(selected ? null : cat); setBulkSub('') }}
                            disabled={bulkSaving}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: '4px',
                              padding: '4px 8px', fontSize: '0.6875rem', borderRadius: 'var(--radius-full)',
                              border: selected ? '1px solid var(--accent)' : '1px solid var(--glass-border)',
                              background: selected ? 'var(--accent-muted)' : 'var(--glass-bg)',
                              color: selected ? 'var(--accent)' : 'var(--text-secondary)',
                              cursor: bulkSaving ? 'wait' : 'pointer', fontFamily: 'var(--font-family)',
                            }}
                          >
                            <span>{get_icon(cat)}</span>
                            <span>{cat}</span>
                            {selected && <Check size={10} />}
                          </button>
                        )
                      })}
                    </div>
                    {bulkCat && (subcategoryCatalog[bulkCat]?.length ?? 0) > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: 8 }}>
                        <span style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', fontWeight: 700, width: '100%' }}>
                          <Tag size={10} /> תת-קטגוריה (לא חובה)
                        </span>
                        {(subcategoryCatalog[bulkCat] ?? []).map((sub) => {
                          const selected = sub === bulkSub
                          return (
                            <button
                              key={sub}
                              onClick={() => setBulkSub(selected ? '' : sub)}
                              disabled={bulkSaving}
                              style={{
                                display: 'inline-flex', alignItems: 'center', gap: '4px',
                                padding: '4px 8px', fontSize: '0.6875rem', borderRadius: 'var(--radius-full)',
                                border: selected ? '1px solid var(--accent)' : '1px solid var(--glass-border)',
                                background: selected ? 'var(--accent-muted)' : 'var(--glass-bg)',
                                color: selected ? 'var(--accent)' : 'var(--text-secondary)',
                                cursor: bulkSaving ? 'wait' : 'pointer', fontFamily: 'var(--font-family)',
                              }}
                            >
                              <span>{get_subcategory_icon(sub)}</span>
                              <span>{sub}</span>
                              {selected && <Check size={10} />}
                            </button>
                          )
                        })}
                      </div>
                    )}
                    <label
                      style={{
                        display: 'flex', alignItems: 'center', gap: '7px', marginBottom: 8,
                        padding: '7px 10px', borderRadius: 'var(--radius-md, 8px)',
                        border: bulkOnlyThis ? '1px solid var(--accent)' : '1px dashed var(--glass-border)',
                        background: bulkOnlyThis ? 'var(--accent-muted)' : 'transparent',
                        cursor: 'pointer', fontSize: '0.6875rem', fontWeight: 600,
                        color: bulkOnlyThis ? 'var(--accent)' : 'var(--text-secondary)',
                        fontFamily: 'var(--font-family)',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={bulkOnlyThis || bulkHasGenericBit}
                        onChange={(e) => setBulkOnlyThis(e.target.checked)}
                        disabled={bulkSaving || bulkHasGenericBit}
                        style={{ accentColor: 'var(--accent)', margin: 0, flexShrink: 0 }}
                      />
                      <Lock size={11} style={{ flexShrink: 0 }} />
                      <span>אל תשנה סיווג של עסקאות דומות — רק העסקאות שסומנו</span>
                    </label>
                    {bulkError && <p role="alert">לא הצלחנו לשמור את כל השינויים. נסו שוב.</p>}
                    <button
                      onClick={handleBulkSave}
                      disabled={bulkSaving || !bulkCat}
                      style={{
                        width: '100%', padding: '9px 18px', borderRadius: 'var(--radius-full)',
                        border: 'none',
                        background: bulkCat ? 'var(--accent)' : 'var(--glass-bg)',
                        color: bulkCat ? 'var(--on-accent, #fff)' : 'var(--text-muted)',
                        fontSize: '0.8125rem', fontWeight: 700,
                        cursor: bulkSaving || !bulkCat ? 'not-allowed' : 'pointer',
                        fontFamily: 'var(--font-family)',
                      }}
                    >
                      {bulkSaving
                        ? 'מעביר…'
                        : bulkCat
                          ? `העבר ${selectedIds.size === 1 ? 'עסקה אחת' : `${selectedIds.size} עסקאות`} ל${bulkCat}`
                          : 'בחרו קטגוריית יעד'}
                    </button>
                  </>
                )}
              </div>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}
