import { useEffect, useState } from 'react'
import { transactionsApi } from '../../services/api'
import OwnerSwitch from './OwnerSwitch'

export default function ReportOwners({ sessionId }: { sessionId: string }) {
  const [names, setNames] = useState<string[]>([])
  useEffect(() => {
    const controller = new AbortController()
    transactionsApi.getOwners(sessionId, controller.signal)
      .then(owners => { if (!controller.signal.aborted) setNames(owners) })
      .catch(() => { if (!controller.signal.aborted) setNames([]) })
    return () => controller.abort()
  }, [sessionId])
  return <OwnerSwitch owners={names}/>
}
