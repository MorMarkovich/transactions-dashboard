import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowLeft, ChevronDown, LayoutGrid, ListFilter, LockKeyhole, ReceiptText, Wallet } from 'lucide-react'
import PinkasBrand from '../components/common/PinkasBrand'
import PublicHeader from '../components/common/PublicHeader'

const activity = [
  { name: 'קניות לבית', category: 'אוכל', amount: '₪486', icon: 'shopping' },
  { name: 'ארוחת ערב', category: 'בילויים', amount: '₪218', icon: 'dining' },
  { name: 'נסיעות', category: 'הוצאות משתנות', amount: '₪86', icon: 'travel' },
]
const months = ['יונ׳', 'יול׳', 'אוג׳', 'ספט׳', 'אוק׳', 'נוב׳']
const spending = [48, 57, 51, 75, 85, 70]
const features = [
  { icon: LayoutGrid, title: 'סקירה חודשית', text: 'ראו הכנסות והוצאות יחד, עם השוואה לחודש הקודם ופירוט לפי קטגוריה.' },
  { icon: ReceiptText, title: 'כל העסקאות במקום אחד', text: 'חפשו לפי בית עסק, סננו לפי תקופה ועדכנו קטגוריה ישירות מתוך העסקה.' },
  { icon: Wallet, title: 'תקציב וחיסכון', text: 'עקבו אחר תקציב לפי קטגוריה והתקדמות לעבר יעדי החיסכון שלכם.' },
]
const questions = [
  { title: 'איך מוסיפים תנועות לפנקס?', text: 'אחרי ההתחברות אפשר לייבא דוחות מהבנק או מחברת האשראי. בחשבונות שהוגדר בהם סנכרון מקומי אפשר גם לרענן ישירות ממסך החשבונות.' },
  { title: 'אפשר לתקן קטגוריה של עסקה?', text: 'כן. פתחו את העסקה, בחרו קטגוריה ותת־קטגוריה ושמרו את השינוי.' },
  { title: 'אפשר להתרשם לפני שמוסיפים נתונים?', text: 'כן. אחרי ההתחברות אפשר לפתוח את הדשבורד עם נתוני דוגמה. הדוגמה אינה נשמרת בחשבון.' },
]

export default function Landing() {
  const [view, setView] = useState<'overview' | 'activity' | 'audit'>('overview')

  return (
    <div className="pinkas-landing" dir="rtl">
      <a href="#main-content" className="pinkas-skip">דילוג לתוכן</a>
      <PublicHeader actions={<>
        <Link to="/login">התחברות</Link>
        <Link to="/login?mode=register" className="pinkas-primary-action">פתיחת חשבון</Link>
      </>}>
        <nav className="landing-section-nav" aria-label="ניווט באתר">
          <a href="#features">יכולות</a><a href="#preview">הדגמה</a><a href="#faq">שאלות נפוצות</a>
        </nav>
      </PublicHeader>
      <main id="main-content" className="pinkas-public-width">
        <div className="landing-hero">
          <div className="landing-intro">
            <h1>כמה הוצאנו<br /><span>החודש?</span></h1>
            <p>עברו מהסכום החודשי לעסקה בודדת, בדקו מה ירד בבנק וראו כמה נשאר בתקציב המשפחתי.</p>
            <div className="landing-actions">
              <Link to="/login?mode=register" className="pinkas-primary-action">פתיחת חשבון <ArrowLeft size={18} aria-hidden="true" /></Link>
              <a href="#preview" className="landing-demo-link">הצצה לדשבורד <ArrowDown size={16} aria-hidden="true" /></a>
            </div>
            <span className="landing-privacy"><LockKeyhole size={15} aria-hidden="true" /> גישה לנתונים דרך החשבון שלכם</span>
          </div>
          <section id="preview" className="landing-preview" aria-label="הדגמת פנקס">
            <div className="landing-preview-head">
              <div className="landing-switcher" aria-label="תצוגת הדגמה">
                <button type="button" aria-pressed={view === 'overview'} onClick={() => setView('overview')}>סקירה</button>
                <button type="button" aria-pressed={view === 'activity'} onClick={() => setView('activity')}>עסקאות</button>
                <button type="button" aria-pressed={view === 'audit'} onClick={() => setView('audit')}>איך חישבנו?</button>
              </div>
              <span>נתוני דוגמה</span>
            </div>
            {view === 'overview' ? (
              <div className="landing-preview-body">
                <div className="landing-preview-summary">
                  <div><span>הוצאות החודש</span><strong dir="ltr">₪8,460</strong><small><ArrowDown size={14} /> 18% פחות מהחודש שעבר</small></div>
                  <div className="landing-chart" dir="ltr" role="img" aria-label="גרף הוצאות לדוגמה מיוני עד נובמבר, עם ירידה בנובמבר">
                    {spending.map((value, index) => <div key={months[index]}><i style={{ height: `${value}%` }} /><span>{months[index]}</span></div>)}
                  </div>
                </div>
                <div className="landing-preview-totals">
                  <div><span>הכנסות</span><strong dir="ltr">₪12,800</strong></div>
                  <div><span>הכנסות פחות הוצאות</span><strong dir="ltr">₪4,340</strong></div>
                </div>
              </div>
            ) : view==='audit' ? (
              <div className="landing-preview-body intro-audit">
                <h2>מאיפה הגיע הסכום?</h2>
                <div>הוצאות ששולמו ישירות בבנק <bdi dir="ltr">₪3,200</bdi></div>
                <div>עסקאות בכרטיסי אשראי <bdi dir="ltr">₪5,460</bdi></div>
                <div>פחות זיכויים בכרטיס <bdi dir="ltr">₪200</bdi></div>
                <div>סך הוצאות החודש <strong dir="ltr">₪8,460</strong></div>
                <p>חיוב חברת האשראי בעו״ש כבר מיוצג בפירוט הכרטיס ולכן נספר פעם אחת.</p>
              </div>
            ) : (
              <div className="landing-preview-body landing-activity">
                <h2>עסקאות אחרונות <ListFilter size={17} /></h2>
                {activity.map(({ name, category, amount, icon }) => (
                  <div className="landing-activity-row" key={name}><span className={`landing-activity-icon ${icon}`}><ReceiptText size={17} /></span><div><strong>{name}</strong><small>{category}</small></div><bdi>{amount}</bdi></div>
                ))}
              </div>
            )}
          </section>
        </div>
        <section id="features" className="landing-features" aria-labelledby="features-title">
          <h2 id="features-title">ככה נראה הכסף כשכל המידע במקום אחד.</h2>
          <div>{features.map(({ icon: Icon, title, text }) => <article key={title}>
            <span className="landing-feature-icon"><Icon size={22} aria-hidden="true" /></span>
            <h3>{title}</h3><p>{text}</p>
          </article>)}</div>
        </section>
        <section id="faq" className="landing-faq" aria-labelledby="faq-title">
          <h2 id="faq-title">שאלות נפוצות</h2>
          <div className="landing-faq-list">{questions.map(({ title, text }) => <details key={title}><summary>{title}<ChevronDown size={20} aria-hidden="true" /></summary><p>{text}</p></details>)}</div>
        </section>
      </main>
      <footer className="landing-footer"><div className="pinkas-public-width"><PinkasBrand /><Link to="/login">התחברות <ArrowLeft size={17} aria-hidden="true" /></Link></div></footer>
    </div>
  )
}
