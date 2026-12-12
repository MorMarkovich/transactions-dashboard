import { type RefObject, useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Search,
  LayoutDashboard, CreditCard,
  Receipt,
  CalendarRange,
  TrendingUp,
  Store,
  Wallet,
  Target,
  Database,
  UserCog,
  PiggyBank,
  Sun,
  Moon,
  X,
} from 'lucide-react'
import { useTheme } from '../../hooks/useTheme'
import { pushOverlay, removeOverlay, isTopOverlay } from '../../lib/overlayStack'

interface CommandItem {
  id: string
  label: string
  icon: React.ReactNode
  action: () => void
  keywords: string[]
  group: string
}

interface CommandPaletteProps {
  isOpen: boolean
  onClose: () => void
  fallbackFocusRef?: RefObject<HTMLElement | null>
}

export default function CommandPalette({ isOpen, onClose, fallbackFocusRef }: CommandPaletteProps) {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const sessionId = searchParams.get('session_id')
  const { theme, toggleTheme } = useTheme()
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const overlayIdRef = useRef<string | null>(null)

  const sessionQuery = sessionId ? `?session_id=${sessionId}` : ''

  const commands: CommandItem[] = useMemo(
    () => [
      { id: 'dashboard', label: 'סקירה', icon: <LayoutDashboard size={18} />, action: () => navigate(`/${sessionQuery}`), keywords: ['dashboard', 'סקירה', 'דשבורד', 'ראשי', 'בית'], group: 'ניווט' },
      { id: 'transactions', label: 'עסקאות', icon: <Receipt size={18} />, action: () => navigate(`/transactions${sessionQuery}`), keywords: ['transactions', 'עסקאות', 'רשימה'], group: 'ניווט' },
      { id: 'cards', label: 'כרטיסי אשראי', icon: <CreditCard size={18} />, action: () => navigate(`/cards${sessionQuery}`), keywords: ['cards', 'אשראי', 'חיוב'], group: 'ניווט' },
      { id: 'monthly', label: 'השוואת חודשים', icon: <CalendarRange size={18} />, action: () => navigate(`/monthly${sessionQuery}`), keywords: ['monthly', 'פילוח', 'חודשי', 'חודשים', 'השוואה'], group: 'ניווט' },
      { id: 'trends', label: 'מגמות', icon: <TrendingUp size={18} />, action: () => navigate(`/trends${sessionQuery}`), keywords: ['trends', 'מגמות', 'גרפים'], group: 'ניווט' },
      { id: 'merchants', label: 'בתי עסק', icon: <Store size={18} />, action: () => navigate(`/merchants${sessionQuery}`), keywords: ['merchants', 'בתי עסק', 'חנויות'], group: 'ניווט' },
      { id: 'budget', label: 'תקציב', icon: <Target size={18} />, action: () => navigate(`/budget${sessionQuery}`), keywords: ['budget', 'תקציב', 'יעד', 'מגבלה'], group: 'ניווט' },
      { id: 'income', label: 'הכנסות', icon: <Wallet size={18} />, action: () => navigate(`/income${sessionQuery}`), keywords: ['income', 'הכנסות'], group: 'ניווט' },
      { id: 'savings', label: 'חיסכון', icon: <PiggyBank size={18} />, action: () => navigate(`/savings${sessionQuery}`), keywords: ['savings', 'חיסכון', 'יעדים', 'חסכון'], group: 'ניווט' },
      { id: 'data', label: 'ניהול מידע', icon: <Database size={18} />, action: () => navigate(`/data-management${sessionQuery}`), keywords: ['data', 'מידע', 'נתונים', 'ניהול', 'management'], group: 'ניווט' },
      { id: 'account', label: 'חשבון', icon: <UserCog size={18} />, action: () => navigate(`/account${sessionQuery}`), keywords: ['account', 'חשבון', 'פרופיל', 'סיסמה', 'מייל', 'settings'], group: 'ניווט' },
      { id: 'theme', label: theme === 'dark' ? 'מצב בהיר' : 'מצב כהה', icon: theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />, action: () => { toggleTheme(); onClose() }, keywords: ['theme', 'dark', 'light', 'כהה', 'בהיר', 'מצב'], group: 'פעולות' },
    ],
    [navigate, sessionQuery, theme, toggleTheme, onClose],
  )

  const filteredCommands = useMemo(() => {
    if (!query.trim()) return commands
    const q = query.toLowerCase()
    return commands.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(q) ||
        cmd.keywords.some((kw) => kw.toLowerCase().includes(q)),
    )
  }, [commands, query])

  // Reset on open
  useEffect(() => {
    if (isOpen) {
      setQuery('')
      setSelectedIndex(0)
      setTimeout(() => inputRef.current?.focus(), 50)
    }
  }, [isOpen])

  // Modal behaviour: remember opener, trap Tab, close on Escape from anywhere, restore focus
  useEffect(() => {
    if (!isOpen) return
    const id = pushOverlay()
    overlayIdRef.current = id
    const opener = document.activeElement as HTMLElement | null
    const fallbackTarget = fallbackFocusRef?.current
    const onKey = (e: KeyboardEvent) => {
      if (!isTopOverlay(id)) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
        return
      }
      if (e.key !== 'Tab') return
      const dlg = dialogRef.current
      if (!dlg) return
      const items = Array.from(dlg.querySelectorAll<HTMLElement>('button, input, [href], [tabindex]:not([tabindex="-1"])')).filter((el) => !el.hasAttribute('disabled'))
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement as HTMLElement | null
      if (!dlg.contains(active)) {
        e.preventDefault()
        first.focus()
      } else if (e.shiftKey && active === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      removeOverlay(id)
      overlayIdRef.current = null
      const returnTarget = opener?.isConnected && opener.getClientRects().length > 0 ? opener : fallbackTarget
      if (returnTarget?.isConnected) returnTarget.focus({ preventScroll: true })
    }
  }, [isOpen, onClose, fallbackFocusRef])

  // Keep selected index in bounds
  useEffect(() => {
    if (selectedIndex >= filteredCommands.length) {
      setSelectedIndex(Math.max(0, filteredCommands.length - 1))
    }
  }, [filteredCommands.length, selectedIndex])

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault()
          setSelectedIndex((prev) => Math.min(prev + 1, filteredCommands.length - 1))
          break
        case 'ArrowUp':
          e.preventDefault()
          setSelectedIndex((prev) => Math.max(prev - 1, 0))
          break
        case 'Enter':
          e.preventDefault()
          if (filteredCommands[selectedIndex]) {
            filteredCommands[selectedIndex].action()
            onClose()
          }
          break
        case 'Escape':
          e.stopPropagation()
          e.preventDefault()
          onClose()
          break
      }
    },
    [filteredCommands, selectedIndex, onClose],
  )

  // Scroll selected item into view
  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const selected = list.children[selectedIndex] as HTMLElement
    if (selected) {
      selected.scrollIntoView({ block: 'nearest' })
    }
  }, [selectedIndex])

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={onClose}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0, 0, 0, 0.5)',
              backdropFilter: 'blur(4px)',
              WebkitBackdropFilter: 'blur(4px)',
              zIndex: 100000,
            }}
          />

          {/* Palette */}
          <motion.div
            ref={dialogRef}
            initial={{ opacity: 0, scale: 0.95, y: -20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -20 }}
            transition={{ duration: 0.15, ease: [0.4, 0, 0.2, 1] }}
            role="dialog"
            aria-label="חיפוש עמוד או פעולה"
            aria-modal="true"
            style={{
              position: 'fixed',
              top: '12%',
              maxHeight: '75dvh',
              overflowY: 'auto',
              left: 0,
              right: 0,
              marginInline: 'auto',
              width: 'calc(100% - 32px)',
              maxWidth: '520px',
              zIndex: 100001,
              direction: 'rtl',
            }}
          >
            <div
              style={{
                background: 'var(--glass-bg-hover)',
                backdropFilter: 'blur(24px)',
                WebkitBackdropFilter: 'blur(24px)',
                border: '1px solid var(--glass-border)',
                borderRadius: 'var(--radius-xl, 16px)',
                boxShadow: 'var(--elevation-4)',
                overflow: 'hidden',
              }}
            >
              {/* Search input */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '14px 16px',
                  borderBottom: '1px solid var(--glass-border)',
                }}
              >
                <Search size={18} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); setSelectedIndex(0) }}
                  onKeyDown={handleKeyDown}
                  placeholder="חפש עמוד או פעולה..."
                  style={{
                    flex: 1,
                    minWidth: 0,
                    background: 'transparent',
                    border: 'none',
                    outline: 'none',
                    color: 'var(--text-primary)',
                    fontSize: '0.9375rem',
                    fontFamily: 'var(--font-family)',
                    direction: 'rtl',
                  }}
                />
                <button className="command-close" onClick={onClose} aria-label="סגור חיפוש"><X size={18}/></button>
                <kbd className="command-escape"
                  style={{
                    padding: '2px 6px',
                    fontSize: '0.6875rem',
                    fontFamily: 'var(--font-mono)',
                    color: 'var(--text-muted)',
                    background: 'var(--bg-elevated)',
                    borderRadius: '4px',
                    border: '1px solid var(--glass-border)',
                  }}
                >
                  ESC
                </kbd>
              </div>

              {/* Results */}
              <div
                ref={listRef}
                style={{
                  maxHeight: 'min(320px, 45dvh)',
                  overflowY: 'auto',
                  padding: '8px',
                  // Keep rows clear of the overlay scrollbar (drawn on the
                  // left edge in RTL).
                  paddingInlineEnd: '14px',
                  scrollbarGutter: 'stable',
                  // Structural corner clearance: the list is flush with the
                  // panel's bottom edge, so inset the scroller clear of the
                  // panel's 24px bottom corner curve.
                  marginBottom: 26,
                }}
              >
                {filteredCommands.length === 0 ? (
                  <div
                    style={{
                      padding: '24px 16px',
                      textAlign: 'center',
                      color: 'var(--text-muted)',
                      fontSize: '0.875rem',
                    }}
                  >
                    לא נמצאו תוצאות
                  </div>
                ) : (
                  filteredCommands.map((cmd, idx) => (
                    <button type="button" className="command-result"
                      key={cmd.id}
                      onClick={() => { cmd.action(); onClose() }}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-md, 8px)',
                        cursor: 'pointer',
                        background: idx === selectedIndex ? 'var(--bg-elevated)' : 'transparent',
                        transition: 'background 100ms ease',
                      }}
                    >
                      <span
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          width: 32,
                          height: 32,
                          borderRadius: 8,
                          background: idx === selectedIndex ? 'rgba(129, 140, 248, 0.15)' : 'var(--glass-bg)',
                          color: idx === selectedIndex ? 'var(--accent-primary, #818cf8)' : 'var(--text-secondary)',
                          flexShrink: 0,
                          transition: 'all 100ms ease',
                        }}
                      >
                        {cmd.icon}
                      </span>
                      <div style={{ flex: 1 }}>
                        <p
                          style={{
                            margin: 0,
                            fontSize: '0.875rem',
                            fontWeight: 500,
                            color: 'var(--text-primary)',
                          }}
                        >
                          {cmd.label}
                        </p>
                      </div>
                      {idx === selectedIndex && (
                        <kbd className="command-keyboard-hint"
                          style={{
                            padding: '2px 6px',
                            fontSize: '0.625rem',
                            fontFamily: 'var(--font-mono)',
                            color: 'var(--text-muted)',
                            background: 'var(--glass-bg)',
                            borderRadius: '4px',
                            border: '1px solid var(--glass-border)',
                          }}
                        >
                          Enter &#8629;
                        </kbd>
                      )}
                    </button>
                  ))
                )}
              </div>

              {/* Footer hint */}
              <div
                style={{
                  padding: '8px 16px',
                  borderTop: '1px solid var(--glass-border)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  fontSize: '0.6875rem',
                  color: 'var(--text-muted)',
                }}
              >
                <span className="command-keyboard-hint">&#8593;&#8595; ניווט</span>
                <span className="command-keyboard-hint">&#8629; בחירה</span>
                <span className="command-keyboard-hint">ESC סגירה</span><span className="command-touch-hint">לחצו על תוצאה כדי לפתוח עמוד</span>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}
