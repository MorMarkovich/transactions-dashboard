import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useDashboardWidget } from './useDashboardWidget'

function pending() {
  let resolve!: (value: number) => void
  let reject!: (error: Error) => void
  const promise = new Promise<number>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

it.each(['success', 'failure'])('suppresses a late %s even if the previous request ignores abort', async state => {
  const first = pending(), second = pending(), current = pending()
  const load = vi.fn<(_session: string, _signal: AbortSignal) => Promise<number>>()
    .mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockReturnValueOnce(current.promise)
  const { result, rerender } = renderHook(
    ({ sid, key }: { sid: string | null, key: string }) => useDashboardWidget(sid, key, load),
    { initialProps: { sid: null as string | null, key: 'A' } },
  )
  expect(load).not.toHaveBeenCalled()
  rerender({ sid: 'one', key: 'A' })
  await act(async () => first.resolve(11))
  expect(result.current).toBe(11)
  rerender({ sid: 'one', key: 'B' })
  expect(result.current).toBeUndefined()
  rerender({ sid: 'two', key: 'B' })
  expect(load.mock.calls[1][1].aborted).toBe(true)
  await act(async () => current.resolve(0))
  await act(async () => {
    if (state === 'success') second.resolve(22)
    else second.reject(new Error('stale'))
  })
  expect(result.current).toBe(0)
  rerender({ sid: null, key: 'B' })
  expect(result.current).toBeUndefined()
  expect(load).toHaveBeenCalledTimes(3)
})

it('separates a failed panel from disabled and recovers only on retry', async () => {
  const load = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(8)
  const { result, rerender } = renderHook(key => useDashboardWidget('active', key, load), { initialProps: 'first' })
  await act(async () => {})
  expect(result.current).toBeNull()
  rerender('first')
  expect(load).toHaveBeenCalledTimes(1)
  await act(async () => rerender('retry'))
  expect(result.current).toBe(8)
})
