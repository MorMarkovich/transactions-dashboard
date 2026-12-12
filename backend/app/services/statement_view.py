"""Read-only projections of the imported ledger. No matching by card suffix."""
import re
from collections import defaultdict

import pandas as pd

from .data_processor import drop_neutral_financing
from .settlement_reconciliation import _cents, _text
from .transaction_amounts import salary_income_mask, spending_rows

ISSUERS = {'isracard': 'ישראכרט', 'max': 'MAX', 'amex': 'אמריקן אקספרס',
           'cal': 'כאל', 'visaCal': 'כאל', 'diners': 'דיינרס'}


def _total(series):
    values = [_cents(value) for value in series]
    return None if None in values else sum(values)


def spending_breakdown(scoped):
    """Use the dashboard's own inclusion rules, in agorot."""
    expenses = spending_rows(drop_neutral_financing(scoped))
    values = expenses['_net_expense']
    if _total(values) is None:
        return None
    salary = scoped[salary_income_mask(scoped)]
    # Warn, but never deduplicate or reassign an owner on resemblance alone.
    keys = [k for k in ['_owner', '_provider', 'תאריך', 'תיאור', 'סכום'] if k in salary]
    repeats = salary.duplicated(subset=keys) if keys else []
    bank = expenses[expenses['_is_bank_row'].eq(True)] if '_is_bank_row' in expenses else expenses.iloc[0:0]
    repeated_debits = 0
    if not bank.empty and '_billing_date_imputed' in bank:
        debits = bank[bank['סכום'] < 0]
        explicit = debits[~debits['_billing_date_imputed'].eq(True)]
        imputed = debits[debits['_billing_date_imputed'].eq(True)]
        if not explicit.empty and not imputed.empty:
            grouped = imputed[keys].merge(explicit[keys].drop_duplicates(), how='inner', on=keys)
            repeated_debits = len(grouped)
    return {'debits_cents': _total(values[values > 0]),
            'refunds_cents': -_total(values[values < 0]),
            'possible_debit_repeats': repeated_debits,
            'possible_salary_repeats': int(sum(repeats))}


def statement_view(df):
    """Only a stable ID within owner and provider identifies a card.

    Keep unknowns in an explicitly unattributed cycle. Report missing dates
    and unsupported amounts instead of inventing a billing date or currency.
    """
    expenses = spending_rows(drop_neutral_financing(df))
    counted = set(expenses.index)
    cycles = {}
    numbers = {}
    suffixes = defaultdict(set)
    skipped = pending = 0
    for index, row in df.iterrows():
        provider = _text(row.get('_provider'))
        bank = row.get('_is_bank_row')
        if pd.notna(bank) and bank == True:
            continue
        if provider not in ISSUERS and (pd.isna(bank) or bank != False):
            continue
        if _text(row.get('_card_pending')).lower() in ('true', '1'):
            pending += 1
            continue
        billed = row.get('תאריך_חיוב')
        cents = _cents(row.get('סכום'))
        if (pd.isna(billed) or _text(row.get('_billing_date_imputed')).lower() == 'true'
                or cents is None or _text(row.get('_billed_currency')).upper() not in ('', 'ILS')):
            skipped += 1
            continue
        owner = _text(row.get('_owner'))
        if owner.lower() == 'joint':
            owner = 'משותף'
        source = _text(row.get('_card_source_id'))
        identified = bool(owner and provider in ISSUERS and source and
                          source.lower() not in ('unknown', 'none', 'null', 'nan') and
                          not re.fullmatch(r'[*•\s-]*\d{4}', source))
        # Identity never leaves the session. A label is only for this response.
        key = (owner, provider, source) if identified else None
        number = numbers.setdefault(key, len(numbers) + 1) if identified else None
        last = _text(row.get('ארבע ספרות אחרונות'))
        if identified and re.fullmatch(r'\d{4}', last):
            suffixes[number].add(last)
        day = pd.Timestamp(billed).date().isoformat()
        cycle = cycles.setdefault((owner, provider, number, day), {
            'owner': owner, 'issuer': ISSUERS.get(provider, 'מקור לא מזוהה'),
            'card': number, 'billing_date': day, 'charges_cents': 0, 'credits_cents': 0,
            'spending_cents': 0, 'rows': [],
        })
        cycle['charges_cents'] += max(-cents, 0)
        cycle['credits_cents'] += max(cents, 0)
        if index in counted:
            cycle['spending_cents'] -= cents
        booked = row.get('תאריך')
        cycle['rows'].append({
            'day': pd.Timestamp(booked).date().isoformat() if pd.notna(booked) else '',
            'merchant': _text(row.get('תיאור')), 'amount_cents': cents,
            'included': index in counted, 'category': _text(row.get('קטגוריה')),
        })
    for cycle in cycles.values():
        digits = suffixes[cycle['card']]
        cycle['last_four'] = next(iter(digits)) if len(digits) == 1 else None
        cycle['rows'].sort(key=lambda item: item['day'], reverse=True)
    return {'skipped': skipped, 'pending': pending,
            'cycles': sorted(cycles.values(), key=lambda entry: entry['billing_date'], reverse=True)}
