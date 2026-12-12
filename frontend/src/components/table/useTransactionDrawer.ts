import { useLayoutEffect, useRef } from 'react'
import { isTopOverlay, lockBodyScroll, pushOverlay, removeOverlay, unlockBodyScroll } from '../../lib/overlayStack'

// A transaction can open on top of a category. Restore navigation only
// after the last drawer closes, including when both unmount on navigation.
const background = new Map<HTMLElement, { count: number; inert: boolean }>()

export function useTransactionDrawer(open: boolean, onClose: () => void) {
  const drawer = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useLayoutEffect(() => { close.current = onClose }, [onClose])

  // Install keyboard handling before the first paint. Loading rows or
  // replacing an inline onClose callback must never reorder the stack.
  useLayoutEffect(() => {
    const panel = drawer.current
    if (!open || !panel) return
    const id = pushOverlay()
    const opener = document.activeElement as HTMLElement | null
    const outside = Array.from(document.querySelectorAll<HTMLElement>('.orbit-topbar, .mobile-bottom-nav'))
    for (const el of outside) {
      const state = background.get(el) ?? { count: 0, inert: el.inert }
      state.count++
      background.set(el, state)
      el.inert = true
    }
    lockBodyScroll()
    const handleKey = (event: KeyboardEvent) => {
      if (!isTopOverlay(id) || event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        close.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = Array.from(panel.querySelectorAll<HTMLElement>(
        'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]',
      )).filter(el => el.getClientRects().length && !el.closest('[inert]'))
      const first = items[0]
      const last = items.at(-1)
      const active = document.activeElement
      if (!first || active === panel || !panel.contains(active) || active === (event.shiftKey ? first : last)) {
        event.preventDefault()
        ;((event.shiftKey ? last : first) ?? panel).focus()
      }
    }
    document.addEventListener('keydown', handleKey)
    const target = panel.querySelector<HTMLElement>('button[aria-label="סגור"]') ?? panel
    target.focus({ preventScroll: true })
    return () => {
      document.removeEventListener('keydown', handleKey)
      const wasTop = isTopOverlay(id)
      removeOverlay(id)
      unlockBodyScroll()
      for (const el of outside) {
        const state = background.get(el)
        if (state && --state.count === 0) {
          el.inert = state.inert
          background.delete(el)
        }
      }
      if (wasTop && opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [open])
  return drawer
}
