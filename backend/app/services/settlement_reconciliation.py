"""Retain bank movements while separating actual cash flow from spending estimates."""
from collections import defaultdict
from decimal import Decimal, InvalidOperation
import re

import pandas as pd

_ISSUERS = {
    'isracard': r'(?:ישראכרט|isracard)', 'max': r'(?:מקס|max|לאומי קארד)',
    'cal': r'(?:כ[.]?א[.]?ל|cal)', 'amex': r'(?:אמקס|american express|amex)',
    'diners': r'(?:דיינרס|diners)',
}
_PAYMENT = r'(?:חיוב|סליקה|תשלום|settlement|payment|debit)'


def _text(value):
    return '' if pd.isna(value) else str(value).strip()


def _day(value):
    return pd.Timestamp(value).date() if pd.notna(value) else None


def _cents(value):
    try:
        amount = Decimal(str(value)) * 100
        if amount.is_finite() and amount == amount.to_integral_value():
            return int(amount)
    except InvalidOperation:
        pass
    return None


def _issuer_code(value):
    code = _text(value).lower()
    return 'cal' if code == 'visacal' else code


def _issuer_of_debit(description):
    value = _text(description)
    for issuer, name in _ISSUERS.items():
        if re.fullmatch(rf'(?:{name}\s+{_PAYMENT}|{_PAYMENT}\s+{name})', value, re.I):
            return issuer
    return None


def classify_settlements(df):
    """Classify source debit rows without dropping them.

    Only a preserved, shared statement-link reference can establish an exact
    import-side match. Coincidental equal amounts remain unresolved.
    """
    df['_settlement_status'] = ''
    df['_reconciliation_bank_source'] = False
    df['_spending_partial_source'] = False
    if not {'תיאור', 'סכום', 'תאריך'}.issubset(df.columns):
        return
    groups = defaultdict(list)
    group_rows = defaultdict(list)
    untagged_card_dates = defaultdict(list)
    bank = []
    for i, row in df.iterrows():
        amount = _cents(row['סכום'])
        if amount is None:
            continue
        billed = _day(row.get('תאריך_חיוב'))
        booked = _day(row['תאריך'])
        marker = row.get('_is_bank_row')
        is_bank = (billed is None) if pd.isna(marker) else bool(marker)
        provider = _issuer_code(row.get('_provider'))
        owner = _text(row.get('_owner'))
        source = _text(row.get('_source_file'))
        card_suffix = _text(row.get('ארבע ספרות אחרונות'))
        source_id = _text(row.get('_card_source_id'))
        cycle_link = _text(row.get('_source_statement_link'))
        currency = _text(row.get('_billed_currency')).upper() or 'ILS'
        pending = row.get('_card_pending')
        if is_bank:
            # A legacy blank billing date alone does not prove bank provenance.
            if pd.notna(marker) and marker == True and currency == 'ILS':
                df.at[i, '_reconciliation_bank_source'] = True
            issuer = _issuer_of_debit(row['תיאור'])
            if issuer and amount < 0 and currency == 'ILS':
                bank.append((i, issuer, owner, currency, billed, booked, -amount, cycle_link))
        elif not (pd.notna(pending) and pending == True):
            if provider in _ISSUERS and billed:
                group = (provider, billed, owner, source, source_id, card_suffix, cycle_link, currency)
                groups[group].append(amount)
                group_rows[group].append(i)
            elif not provider and billed and currency == 'ILS':
                untagged_card_dates[billed].append(i)
    candidates = {}
    use_counts = defaultdict(int)
    for i, issuer, owner, currency, billed, booked, amount, cycle_link in bank:
        periods = {d for d in (billed, booked) if d}
        overlap = [k for k in groups if k[0] == issuer and k[-1] == currency and
                   (k[1] in periods or any(k[1].strftime('%Y-%m') == d.strftime('%Y-%m') for d in periods))]
        exact = [k for k in overlap if cycle_link and k[-2] == cycle_link and owner and k[2] == owner
                 and k[3] and k[1] in periods and -sum(groups[k]) == amount]
        unique = exact[0] if len(exact) == 1 and len([k for k in overlap if k[1] in periods]) == 1 else None
        if unique is not None:
            use_counts[unique] += 1
        untagged = [idx for day, indices in untagged_card_dates.items()
                    if any(day.year == d.year and day.month == d.month for d in periods) for idx in indices]
        candidates[i] = (unique, overlap, untagged)
    for i, (key, overlaps, untagged) in candidates.items():
        status = ('matched_import' if key and use_counts[key] == 1 else
                  'unresolved' if overlaps or untagged else 'bank_only')
        df.at[i, '_settlement_status'] = status
        if status == 'unresolved':
            affected = [i, *untagged, *(idx for group in overlaps for idx in group_rows[group])]
            df.loc[affected, '_spending_partial_source'] = True


def excluded_settlement_mask(df):
    if '_settlement_status' not in df.columns:
        return pd.Series(False, index=df.index)
    return df['_settlement_status'].isin(('matched_import', 'unresolved'))


def reconciliation_totals(df):
    """No row identifiers leave this aggregate; minor-unit arithmetic is exact."""
    if 'סכום' not in df.columns or '_settlement_status' not in df.columns:
        return None
    status = df['_settlement_status']
    totals = {key: sum(-(_cents(v) or 0) for v in df.loc[status.eq(key), 'סכום'])
              for key in ('matched_import', 'unresolved', 'bank_only')}
    return {'currency': 'ILS', 'matched_import_cents': totals['matched_import'],
            'unresolved_cents': totals['unresolved'], 'bank_only_cents': totals['bank_only']}



def imported_bank_outflows(df, month):
    """Gross posted debits in a calendar month, never based on card billing date."""
    if not {'_reconciliation_bank_source', 'תאריך', 'סכום'}.issubset(df.columns):
        return None
    bank = df.loc[df['_reconciliation_bank_source'].eq(True)]
    if bank.empty:
        return None
    month_rows = bank.loc[bank['תאריך'].dt.strftime('%m/%Y').eq(month)]
    if month_rows.empty:
        return None
    debit_cents = [_cents(v) for v in month_rows['סכום']]
    if any(v is None for v in debit_cents):
        return None
    gross = sum(-v for v in debit_cents if v < 0)
    settlements = reconciliation_totals(month_rows)
    issuer_debits = sum(settlements[k] for k in ('matched_import_cents', 'unresolved_cents', 'bank_only_cents'))
    return {'currency': 'ILS', 'posted_debits_cents': gross,
            'issuer_debits_cents': issuer_debits, 'other_debits_cents': gross - issuer_debits}
