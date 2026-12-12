import { BookOpen, Car, Coffee, CreditCard, Dumbbell, HeartPulse, House, Landmark, Music, Package, Plane, ShoppingBag, ShoppingBasket, Ticket, Train, Utensils, Wallet } from 'lucide-react'

export default function ActivityIcon({ category, name = '', bank = false }: { category: string; name?: string; bank?: boolean }) {
  const text = name + ' ' + category
  const [Icon, tint] = bank ? [Landmark, 'sage'] as const
    : /קפה|מאפי/.test(text) ? [Coffee, 'sand'] as const
    : /ספרים/.test(text) ? [BookOpen, 'iris'] as const
    : /סופר |סופרמרקט|שוק|מכולת/.test(text) ? [ShoppingBasket, 'sage'] as const
    : /אוכל|מסעד|ערב/.test(text) ? [Utensils, 'sand'] as const
    : /בילו|הופעה/.test(text) ? [Ticket, 'rose'] as const
    : /תרבות/.test(text) ? [Music, 'rose'] as const
    : /ספורט|פילאטיס/.test(text) ? [Dumbbell, 'iris'] as const
    : /רכב|דלק|חניון/.test(text) ? [Car, 'sky'] as const
    : /תחבורה/.test(text) ? [Train, 'sky'] as const
    : /שוטפות|בית|דירה|חשמל/.test(text) ? [House, 'sand'] as const
    : /טיול|טיסות|מלון/.test(text) ? [Plane, 'sky'] as const
    : /בריא|תרופות/.test(text) ? [HeartPulse, 'rose'] as const
    : /קניות|חנות|פרחים/.test(text) ? [ShoppingBag, 'iris'] as const
    : /כרטיס|אשראי/.test(text) ? [CreditCard, 'sky'] as const
    : /הכנסה|משכורת/.test(text) ? [Wallet, 'sage'] as const : [Package, 'stone'] as const
  return <i aria-hidden="true" className={'activity-glyph ' + tint}><Icon size={19} strokeWidth={1.8}/></i>
}
