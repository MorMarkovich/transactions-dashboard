/**
 * TypeScript types for the transactions dashboard
 */

export interface Transaction {
  תאריך: string;
  תיאור: string;
  קטגוריה: string;
  קטגוריה_משנה?: string;
  _is_refund?: boolean;
  _settlement_status?: 'matched_import' | 'unresolved' | 'bank_only' | '';
  _owner?: string;
  _refund_charge?: { date: string; amount: number } | null;
  סכום: number;
  סכום_מוחלט?: number;
  חודש?: string;
  יום_בשבוע?: number;
  תאריך_חיוב?: string | null;
  'ארבע ספרות אחרונות'?: string | number | null;
  חודש_חיוב?: string;
  הערות?: string;
  id?: number;
  /** Pinned by "אל תשנה סיווג של עסקאות דומות" — rules/AI never touch it. */
  _locked?: boolean;
}

export interface SimilarTransaction {
  transaction?: Transaction;
  date: string;
  description: string;
  amount: number;
}

export interface TransactionResponse {
  transactions: Transaction[];
  total: number;
  total_amount?: number;
  avg_transaction?: number;
  expense_count?: number;
  income_count?: number;
  total_expenses?: number;
  settlements?: { matched_import_cents: number; unresolved_cents: number; bank_only_cents: number };
  spending_partial?: boolean;
  total_income?: number;
  median_transaction?: number;
  max_transaction?: { description: string; amount: number } | null;
  min_transaction?: { description: string; amount: number } | null;
  category_breakdown?: { name: string; total: number; count: number; percent: number }[];
  date_from?: string | null;
  date_to?: string | null;
  page?: number;
  page_size?: number;
}

export interface SessionInfo {
  total_rows: number;
  columns: string[];
  date_from: string | null;
  date_to: string | null;
  billing_date_from: string | null;
  billing_date_to: string | null;
  expense_count: number;
  income_count: number;
  total_expenses: number;
  total_income: number;
  categories: { name: string; count: number; expense_total: number; income_total: number }[];
  months: string[];
  has_billing_date: boolean;
  /** Bank-reported balances (יתרת עו"ש) per source file, captured by
   *  bank-sync at scrape time. Absent/empty for snapshots saved before
   *  balances were captured; card sources never appear here. */
  account_balances?: { source_file: string; balance: number; as_of: string }[];
}

export interface MetricsData {
  spending_partial?: boolean;
  total_transactions: number;
  total_expenses: number;
  total_income: number;
  average_transaction: number;
  trend?: 'up' | 'down' | null;
  has_billing_date?: boolean;
}

export interface FileUploadResponse {
  success: boolean;
  message: string;
  /** rows the parser skipped, by reason: summary / blank / invalid_date /
   *  invalid_amount / zero_amount. Present only when non-empty. */
  dropped_rows?: Record<string, number>;
  session_id?: string;
  sheets?: string[];
  transaction_count?: number;
  duplicates_removed?: number;
  cc_payments_removed?: number;
  /** merchant→category assignments the AI resolved this restore (incl. via web
   *  search), returned so the client can persist them as rules — resolving each
   *  merchant once instead of re-querying on every load. */
  ai_categorized?: { merchant: string; category: string }[];
}

export interface SessionFileInfo {
  name: string;
  transaction_count: number;
  expense_count: number;
  income_count: number;
  total_expenses: number;
  total_income: number;
  date_from: string | null;
  date_to: string | null;
  /** Bank-reported balance (יתרת עו"ש) for bank source files, with the
   *  scrape timestamp it was observed at. Null for card files and for
   *  snapshots saved before balances were captured. */
  balance?: number | null;
  balance_as_of?: string | null;
}

export interface ChartData {
  data: Array<{
    labels?: string[];
    values?: number[];
    x?: string[];
    y?: number[];
  }>;
  layout: Record<string, unknown>;
}

export interface CategoryData {
  קטגוריה: string;
  סכום_מוחלט: number;
  אחוז?: number;
}

export interface DonutChartData {
  categories: CategoryData[];
  total: number;
}

export interface TransactionFilters {
  hide_salary?: boolean;
  ledger_kind?: 'all' | 'spending' | 'refunds' | 'settlements' | 'activity';
  month?: string;
  date_type?: 'transaction' | 'billing';
  start_date?: string;
  end_date?: string;
  category?: string;
  subcategory?: string;
  search?: string;
  min_amount?: number;
  max_amount?: number;
  sort_by?: string;
  sort_order?: 'asc' | 'desc';
  page?: number;
  page_size?: number;
}

// V2 Chart Data (raw format for Recharts)
export interface RawDonutData {
  categories: { name: string; value: number }[];
  total: number;
}

export interface IncomeSourceItem {
  name: string;
  value: number;
  count: number;
}

export interface IncomeSourcesData {
  sources: IncomeSourceItem[];
  total: number;
}

export interface RawMonthlyData {
  months: { month: string; amount: number; income?: number; spending_partial?: boolean; possible_salary_repeats?: number; possible_debit_repeats?: number }[];
}

export interface RawWeekdayData {
  days: { day: string; amount: number }[];
}

export interface RawTrendData {
  points: { date: string; balance: number }[];
}

// Merchants
export interface MerchantData {
  spending_partial?: boolean;
  merchants: {
    name: string;
    total: number;
    count: number;
    average: number;
  }[];
}

// Trend Statistics
export interface TrendStats {
  max_expense: number;
  daily_avg: number;
  median: number;
  transaction_count: number;
  monthly: {
    month: string;
    amount: number;
    change_pct: number | null;
  }[];
}

// Heatmap
export interface HeatmapData {
  categories: string[];
  months: string[];
  data: number[][];
}

// Income Management
export interface Income {
  id: string;
  user_id: string;
  description: string;
  amount: number;
  income_type: string;
  recurring: string;
  created_at: string;
}

export interface BudgetSummary {
  total_income: number;
  total_expenses: number;
  balance: number;
  utilization: number; // percentage 0-100
}

export interface UploadHistory {
  id: string;
  file_name: string;
  row_count: number;
  total_expenses: number;
  total_income: number;
  uploaded_at: string;
}

// ─── Analytics (Premium) ──────────────────────────────────────────

export interface RecurringTransaction {
  merchant: string;
  average_amount: number;
  frequency: string;
  count: number;
  next_expected: string;
  total: number;
  interval_days: number;
}

export interface RecurringData {
  recurring: RecurringTransaction[];
}

export interface ForecastData {
  forecast_amount: number;
  confidence: 'low' | 'medium' | 'high';
  trend_direction: 'up' | 'down' | 'stable';
  monthly_data: { month: string; amount: number }[];
  avg_monthly: number;
}

export interface WeeklySummaryData {
  this_week: { total: number; count: number; top_category: string };
  last_week: { total: number; count: number; top_category: string };
  change_pct: number;
}

export interface SpendingVelocityData {
  daily_avg: number;
  rolling_7day: number;
  rolling_30day: number;
  daily_data: { date: string; amount: number }[];
}

export interface AnomalyItem {
  transaction?: Transaction;
  description: string;
  amount: number;
  category: string;
  date: string;
  deviation: number;
  category_mean: number;
  category_std: number;
}

export interface AnomalyData {
  anomalies: AnomalyItem[];
}

export interface SearchResult {
  results: Transaction[];
  total: number;
}

export interface SavingsGoal {
  id: string
  name: string
  target_amount: number
  current_amount: number
  deadline?: string
  category: string
  color: string
  created_at: string
}

// Category snapshot: enriched analytical data per category
export interface CategorySnapshotItem {
  name: string
  total: number
  count: number
  percent: number
  avg_transaction: number
  monthly_avg: number
  months_active: number
  month_change: number
  top_merchant: string | null
  top_merchant_total: number
  merchants?: string[]
  sparkline: number[]
}

export interface CategorySnapshotData {
  categories: CategorySnapshotItem[]
  total: number
  total_count: number
  month_count: number
  last_month: string | null
  prev_month: string | null
}

// Month overview: income vs expenses by category for a specific month
export interface MonthOverviewCategory {
  name: string
  expenses: number
  income: number
}

export interface CardCycle {
  owner: string
  issuer: string
  card: number | null
  last_four: string | null
  billing_date: string
  charges_cents: number
  credits_cents: number
  spending_cents: number
  rows: { day: string; merchant: string; amount_cents: number; included: boolean; category: string }[]
}

export interface CardStatements {
  skipped: number
  pending: number
  cycles: CardCycle[]
}

export interface SettlementComparison {
  issuer: string
  day: string
  detail_owner: string
  bank_cents: number
  detail_cents: number
  included_cents: number
}

export interface MonthOverviewData {
  settlement_comparisons?: SettlementComparison[]
  breakdown?: { debits_cents: number; refunds_cents: number; possible_salary_repeats: number; possible_debit_repeats: number } | null
  month: string
  spending_partial?: boolean
  categories: MonthOverviewCategory[]
  total_expenses: number
  total_income: number
  transaction_count: number
  imported_bank_outflow?: {
    currency: 'ILS'
    posted_debits_cents: number
    issuer_debits_cents: number
    other_debits_cents: number
  }
  settlements?: {
    currency: 'ILS'
    matched_import_cents: number
    unresolved_cents: number
    bank_only_cents: number
  }
  /** One cumulative amount per elapsed calendar day. Null if daily attribution is unavailable. */
  cumulative_expenses?: number[] | null
}

// AI category audit (second opinion over all expense merchants)
export interface CategoryAuditProposal {
  merchant: string
  current_category: string
  proposed_category: string
  confidence: number
  reason: string
  count: number
  total: number
  issuer_category: string | null
  /** The keyword catalog has an opinion on this merchant — the automatic
   *  background audit must not fight it (the catalog governs on restore). */
  catalog_hit?: boolean
}

// Drill-down: category transactions
export interface CategoryTransactionsData {
  transactions: Transaction[]
  total: number
  count: number
}

// Drill-down: merchant breakdown within a category
export interface CategoryMerchantItem {
  name: string
  total: number
  count: number
}

export interface CategoryMerchantsData {
  merchants: CategoryMerchantItem[]
  total: number
}

// Industry monthly: expenses per category per month for comparison
export interface IndustryMonthlySeries {
  name: string
  data: number[]
}

export interface IndustryMonthlyData {
  months: string[]
  series: IndustryMonthlySeries[]
}

// Month-by-month comparison by category (with each cell's % of that month's total)
export interface ComparisonCell {
  amount: number
  pct_of_month: number
  delta_abs: number
  delta_pct: number
}

export interface CategoryMonthlyComparisonRow {
  name: string
  total: number
  pct_of_grand: number
  months: Record<string, ComparisonCell>
}

export interface CategoryMonthlyComparisonData {
  months: string[]
  partial_months?: string[]
  categories: CategoryMonthlyComparisonRow[]
  month_totals: Record<string, number>
  grand_total: number
}

// Category/subcategory catalog (seeded names + icons) from the backend
export interface CatalogCategory {
  name: string
  icon: string
}

export interface CatalogSubcategory {
  name: string
  icon: string
}

export interface CategoryCatalog {
  categories: CatalogCategory[]
  subcategories: Record<string, CatalogSubcategory[]>
}

// User-defined merchant→category (+ optional subcategory) override rule
export interface CategoryRule {
  merchant: string
  category: string
  subcategory?: string | null
  source?: 'legacy' | 'manual' | 'ai'
  updated_at?: string | null
}

export interface IncomeTransactionDetail { transaction?:Transaction; id:number; date:string; source:string; amount:number; category:string; subcategory:string; account:string; notes:string; month:string }
export interface IncomeAnalysisData { possible_salary_repeats?: number; transactions:IncomeTransactionDetail[]; total:number; count:number; average:number; months:{name:string;value:number;count:number}[]; sources:{name:string;value:number;count:number}[]; categories:{name:string;value:number;count:number}[] }
