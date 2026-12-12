import type { SettlementComparison } from '../../services/types'
import { formatCurrency } from '../../utils/formatting'

const money = (cents: number) => <bdi dir="ltr">{formatCurrency(cents / 100)}</bdi>
const gap = (row: SettlementComparison) => row.detail_cents - row.bank_cents

interface Props {
  rows?: SettlementComparison[]
  unresolved: number
  filtered: boolean
  billing: boolean
}

export default function SettlementNotice({ rows, unresolved, filtered, billing }: Props) {
  const comparable = !filtered && billing && rows?.length && unresolved > 0
    && rows.reduce((sum, row) => sum + row.bank_cents, 0) === unresolved

  if (!comparable) {
    return <div className="settlement-note" role="status">
      <strong>סיכום ההוצאות חלקי</strong>
      <p>יש חיובי אשראי בבנק שעדיין לא קושרו לעסקאות.
        {!filtered && billing && unresolved > 0 && <> סכום החיובים בבנק הוא {money(unresolved)}. גובה הפער עדיין לא ידוע.</>}
        {' '}חיובי הבנק האלה לא נוספו שוב להוצאות.</p>
      {(filtered || !billing) && <p>להשוואה לפי מועד חיוב יש לבחור את כל הבעלים והקטגוריות ולסנן לפי תאריך חיוב.</p>}
    </div>
  }

  const detail = rows.reduce((sum, row) => sum + row.detail_cents, 0)
  const included = rows.reduce((sum, row) => sum + row.included_cents, 0)
  const diff = detail - unresolved
  const allEqual = rows.every(row => gap(row) === 0)

  return <section className="settlement-note" aria-label="השוואת חיובי אשראי">
    <div role="status">
      <strong>{allEqual ? 'הסכומים זהים בכל מועד, העסקאות טרם אומתו'
        : !diff ? 'הסכום הכולל זהה, אך יש פערים בין מועדי החיוב'
        : <>בפירוט האשראי יש {money(Math.abs(diff))} {diff > 0 ? 'יותר' : 'פחות'} מאשר בבנק</>}</strong>
      <p>בבנק {money(unresolved)} · בפירוט אחרי זיכויים {money(detail)}</p>
      <p>מתוך הפירוט נכללו בהוצאות {money(included)}. חיובי הבנק לא נוספו שוב.</p>
    </div>
    <details>
      <summary>פירוט לפי מועד חיוב</summary>
      <ul>{rows.map(row => {
        const difference = gap(row)
        const [year, month, day] = row.day.split('-')
        return <li key={row.issuer + row.day}>
          <header>
            <strong>{row.issuer} · <bdi dir="ltr">{day}.{month}.{year}</bdi></strong>
            {row.detail_owner && <span>על שם {row.detail_owner} בפירוט</span>}
          </header>
          <div>חיוב בבנק{money(row.bank_cents)}</div>
          <div>פירוט אשראי נטו{money(row.detail_cents)}</div>
          <div><strong>{difference > 0 ? 'יותר בפירוט' : difference < 0 ? 'פחות בפירוט' : 'סכומים זהים'}</strong>{money(Math.abs(difference))}</div>
          {row.included_cents !== row.detail_cents && <div>מתוך הפירוט נכלל בהוצאות{money(row.included_cents)}</div>}
        </li>
      })}</ul>
    </details>
    <small>הסיכום חלקי. ההשוואה מבוססת על חברת האשראי והתאריך בנתונים שנקלטו. עדיין אין קישור מאומת בין החיובים לעסקאות.</small>
  </section>
}
