"""Separate cash-flow signs from income and net spending."""
import re

import pandas as pd

from ..core.constants import FINANCING_CATEGORY


REFUND_PATTERN = re.compile(r'\b(?:refund(?:ed)?|chargeback|זיכוי|החזר|ביטול עסקה)\b', re.IGNORECASE)
_INCOME_PATTERN = re.compile(
    r'\b(?:salary|payroll|משכורת|שכר עבודה|העברת שכר|העב שכר|קצבה|קצבת|מענק)\b|^הכנסה\b',
    re.IGNORECASE,
)
_BANK_CREDIT_PATTERN = re.compile(r'\b(?:זיכוי (?:מ(?:בנק|חשבון)|העברה|בגין העברה)|העברה נכנסת)\b')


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
    labeled_refund = descriptions.str.contains(REFUND_PATTERN) & ~descriptions.str.contains(_BANK_CREDIT_PATTERN)
    return (df['סכום'] > 0) & ~descriptions.str.contains(_INCOME_PATTERN) & (labeled_refund | (card & ~shifted))


def refund_mask(df: pd.DataFrame) -> pd.Series:
    refunds = df['_is_refund'].eq(True) if '_is_refund' in df else detect_refunds(df)
    if 'קטגוריה' in df:
        refunds &= ~df['קטגוריה'].eq(FINANCING_CATEGORY)
    return refunds


def spending_mask(df: pd.DataFrame) -> pd.Series:
    if 'סכום' not in df:
        return pd.Series(False, index=df.index)
    return (df['סכום'] < 0) | refund_mask(df)


def income_mask(df: pd.DataFrame) -> pd.Series:
    if 'סכום' not in df:
        return pd.Series(False, index=df.index)
    return (df['סכום'] > 0) & ~refund_mask(df)


def spending_rows(df: pd.DataFrame) -> pd.DataFrame:
    expenses = df.loc[spending_mask(df)].copy()
    expenses['_net_expense'] = -expenses.get('סכום', pd.Series(dtype=float))
    expenses['_is_refund'] = expenses['_net_expense'] < 0
    return expenses
