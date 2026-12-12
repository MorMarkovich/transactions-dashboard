"""Separate cash-flow signs from income and net spending."""
import re

import pandas as pd

from ..core.constants import FINANCING_CATEGORY
from .settlement_reconciliation import excluded_settlement_mask


REFUND_PATTERN = re.compile(r'\b(?:refund(?:ed)?|chargeback|זיכוי|החזר|ביטול עסקה)\b', re.IGNORECASE)
SALARY_CATEGORY = 'משכורת'
_PAYROLL_PATTERN = re.compile(
    r'\b(?:משכורת|משכורות|שכר\s+(?:עבודה|חודש)|(?:העבר(?:ת)?|העב|הפקדת|תשלום)\s+שכר|salary|payroll)\b'
    r"|(?<!\w)שכ[\"״׳']?ע(?!\w)",
    re.IGNORECASE,
)
_PAYROLL_REVERSAL_PATTERN = re.compile(r'\b(?:refund(?:ed)?|chargeback|החזר|ביטול|תיקון)\b', re.IGNORECASE)
_INCOME_PATTERN = re.compile(
    r'\b(?:salary|payroll|pension|משכורת|שכר עבודה|העברת שכר|העב שכר|קצבה|קצבת|מענק|דמי לידה|דמי אבטלה)\b'
    r'|^(?:הכנסה|ריבית זכות|דיבידנד)\b',
    re.IGNORECASE,
)
_BANK_CREDIT_PATTERN = re.compile(
    r'\b(?:זיכוי (?:מ(?:בנק|חשבון)|העברה|בגין העברה)|העברה נכנסת|הפקדת מזומן|הפקדת שיק)\b'
    r'|\b(?:העברה|קבלת כספים)\s+(?:ביט|בביט|ב[\s-]*bit|bit)\b'
    r'|^(?:incoming transfer|cash deposit|wire credit)\b',
    re.IGNORECASE,
)


def salary_description_mask(descriptions: pd.Series) -> pd.Series:
    """Match specific payroll wording, not bare 'שכר' or an amount threshold."""
    text = descriptions.fillna('').astype(str).str.strip()
    return text.str.contains(_PAYROLL_PATTERN) & ~text.str.contains(_PAYROLL_REVERSAL_PATTERN)


def salary_income_mask(df: pd.DataFrame) -> pd.Series:
    """Clearly labeled incoming payroll, never a debit or a merchant refund."""
    if 'סכום' not in df or 'תיאור' not in df:
        return pd.Series(False, index=df.index)
    # Most imported rows are purchases. Run the text match only for credits,
    # assigning positionally so filtered frames keep their original index.
    credits = df['סכום'].gt(0)
    if credits.hasnans:
        # Preserve nullable boolean semantics for incomplete legacy imports.
        return credits & salary_description_mask(df['תיאור'])
    if credits.any():
        credits.loc[credits] = salary_description_mask(df.loc[credits, 'תיאור']).to_numpy()
    return credits


def non_refund_credit_mask(descriptions: pd.Series) -> pd.Series:
    """Recognize incoming money with a documented purpose of its own."""
    text = descriptions.fillna('').astype(str).str.strip()
    return text.str.contains(_INCOME_PATTERN) | text.str.contains(_BANK_CREDIT_PATTERN) | salary_description_mask(text)


def detect_refunds(df: pd.DataFrame) -> pd.Series:
    """Find merchant credits, including older card rows without a refund flag."""
    if 'סכום' not in df:
        return pd.Series(False, index=df.index)
    descriptions = df.get('תיאור', pd.Series('', index=df.index)).fillna('').astype(str)
    card = df.get('תאריך_חיוב', pd.Series(None, index=df.index)).notna()
    card |= df.get('_provider', pd.Series('', index=df.index)).isin(('max', 'isracard'))
    if '_is_bank_row' in df:
        bank = df['_is_bank_row']
        card = (card | bank.eq(False)) & ~bank.eq(True)
    shifted = df.get('_income_shifted', pd.Series(False, index=df.index)).eq(True)
    labeled_refund = descriptions.str.contains(REFUND_PATTERN)
    return (df['סכום'] > 0) & ~non_refund_credit_mask(descriptions) & (labeled_refund | (card & ~shifted))


def refund_mask(df: pd.DataFrame) -> pd.Series:
    refunds = df['_is_refund'].eq(True) if '_is_refund' in df else detect_refunds(df)
    if 'קטגוריה' in df:
        refunds &= ~df['קטגוריה'].eq(FINANCING_CATEGORY)
    return refunds & ~salary_income_mask(df)


def spending_mask(df: pd.DataFrame) -> pd.Series:
    if 'סכום' not in df:
        return pd.Series(False, index=df.index)
    return ((df['סכום'] < 0) | refund_mask(df)) & ~excluded_settlement_mask(df)


def income_mask(df: pd.DataFrame) -> pd.Series:
    if 'סכום' not in df:
        return pd.Series(False, index=df.index)
    return (df['סכום'] > 0) & ~refund_mask(df)


def spending_rows(df: pd.DataFrame) -> pd.DataFrame:
    expenses = df.loc[spending_mask(df)].copy()
    expenses['_net_expense'] = -expenses.get('סכום', pd.Series(dtype=float))
    expenses['_is_refund'] = expenses['_net_expense'] < 0
    return expenses
