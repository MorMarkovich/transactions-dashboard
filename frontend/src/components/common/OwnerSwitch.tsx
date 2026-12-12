import { useDashboardFilters } from '../../context/FilterContext'

export default function OwnerSwitch({ owners }: { owners: string[] }) {
  const { owner, setOwner } = useDashboardFilters()
  const normalize = (value: string) => value === 'joint' ? 'משותף' : value
  const names = Array.from(new Set(owners.filter(Boolean).map(normalize)))
  if (owner && !names.includes(normalize(owner))) names.push(normalize(owner))
  if (names.length < 2 && !owner) return null
  return (
    <div className="owner-switch" role="group" aria-label="סינון לפי בעלים">
      <button type="button" aria-pressed={!owner} onClick={() => setOwner(null)}>הכל</button>
      {names.map(name => (
        <button type="button" key={name} aria-pressed={normalize(owner || '') === name}
          onClick={() => setOwner(name)}>{name}</button>
      ))}
    </div>
  )
}
