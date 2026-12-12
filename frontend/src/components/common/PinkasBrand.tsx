import Mark from './Mark'
import { Link } from 'react-router-dom'

export default function PinkasBrand({ to = '/', onClick }: { to?: string; onClick?: () => void }) {
  return (
    <Link className="pinkas-brand" to={to} onClick={onClick} aria-label="פנקס – עמוד הבית">
      <Mark/>
      <strong>פנקס</strong>
    </Link>
  )
}
