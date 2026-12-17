import { useEffect, useState } from 'react'
import { Landmark } from 'lucide-react'
import { transactionsApi } from '../../services/api'
import type { SessionInfo } from '../../services/types'
import { formatCurrency, formatDate } from '../../utils/formatting'

type Balance = NonNullable<SessionInfo['account_balances']>[number]

/**
 * Bank-reported account balances (יתרת עו"ש) on the dashboard home.
 * /session-info already returns the newest observation per bank source
 * file; card sources never appear. Renders nothing when the snapshot
 * predates balance capture or the fetch fails.
 */
export default function AccountBalances({ sessionId, refreshKey }: { sessionId: string; refreshKey?: number }) {
  const [balances, setBalances] = useState<Balance[]>([])
  useEffect(() => {
    const controller = new AbortController()
    transactionsApi.getSessionInfo(sessionId, controller.signal)
      .then(info => { if (!controller.signal.aborted) setBalances(info.account_balances ?? []) })
      .catch(() => { if (!controller.signal.aborted) setBalances([]) })
    return () => controller.abort()
  }, [sessionId, refreshKey])
  if (!balances.length) return null
  return (
    <section className="account-balances" aria-label="יתרות חשבונות בנק">
      {balances.map(entry => (
        <div className="account-balance" key={entry.source_file}>
          <Landmark size={16} aria-hidden="true" />
          <span>{entry.source_file}</span>
          <span>יתרת חשבון <strong><bdi dir="ltr">{formatCurrency(entry.balance)}</bdi></strong>
            {entry.as_of && <> · נכון ל־{formatDate(entry.as_of)}</>}</span>
        </div>
      ))}
    </section>
  )
}
