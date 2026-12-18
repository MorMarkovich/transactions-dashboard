"""Read-only projections of the imported ledger. No matching by card suffix."""
import re
from collections import defaultdict

import pandas as pd

from .data_processor import drop_neutral_financing
from .settlement_reconciliation import _cents, _day, _issuer_code, _issuer_of_debit, _text
from .transaction_amounts import salary_income_mask, spending_rows

ISSUERS = {'isracard': 'ישראכרט', 'max': 'MAX', 'amex': 'אמריקן אקספרס',
           'cal': 'כאל', 'diners': 'דיינרס'}


def _statement_rows(frame):
    """Keep the ledger index and optional fields without a pandas Series per row."""
    columns = list(frame.columns)
    for index, *values in frame.itertuples(index=True, name=None):
        yield index, dict(zip(columns, values))


def _repeat_keys(frame):
    # Monthly series carry a grouping key; single-month overviews are already scoped.
    return [k for k in ('_month', '_owner', '_provider', 'תאריך', 'תיאור', 'סכום') if k in frame]


def possible_salary_repeats(scoped):
    """Warn, but never deduplicate or reassign an owner on resemblance alone."""
    salary = scoped.loc[salary_income_mask(scoped)]
    return salary.loc[salary.duplicated(subset=_repeat_keys(salary))] if not salary.empty else salary


def possible_debit_repeats(expenses):
    """An imputed bank debit with a matching, explicitly dated counterpart."""
    if '_is_bank_row' not in expenses or '_billing_date_imputed' not in expenses:
        return expenses.iloc[0:0]
    debits = expenses.loc[expenses['_is_bank_row'].eq(True) & expenses['סכום'].lt(0)]
    imputed = debits['_billing_date_imputed'].eq(True)
    if not imputed.any() or imputed.all():
        return expenses.iloc[0:0]
    keys = _repeat_keys(debits)
    return debits.loc[imputed, keys].merge(debits.loc[~imputed, keys].drop_duplicates(), on=keys)


def spending_breakdown(active, expenses):
    """Reuse the overview's filtered rows and convert each amount once."""
    debits = refunds = 0
    for amount in expenses['_net_expense']:
        cents = _cents(amount)
        if cents is None:
            return None
        if cents > 0:
            debits += cents
        else:
            refunds -= cents
    return {'debits_cents': debits,
            'refunds_cents': refunds,
            'possible_debit_repeats': len(possible_debit_repeats(expenses)),
            'possible_salary_repeats': len(possible_salary_repeats(active))}


def _card_suffix(value):
    """Normalize a stored card suffix to its 4 digits, or '' when unusable.

    Stored values are inconsistent: bare digits ('2478'), a JSON number
    (2478 — which pandas widens to 2478.0 once any row in the column is
    missing), or a masked string ('****2478'). Anything else is not a suffix.
    """
    text = _text(value)
    if re.fullmatch(r'\d+\.0+', text):
        text = text.split('.')[0]
    match = re.fullmatch(r'[*•\s-]*(\d{4})', text)
    return match.group(1) if match else ''


def statement_view(df):
    """Only a stable ID within owner and provider identifies a card.

    Keep unknowns in an explicitly unattributed cycle. Report missing dates
    and unsupported amounts instead of inventing a billing date or currency.
    A card suffix never identifies a group (the card stays None), but an
    unidentified cycle splits by the rows' normalized suffix: a cycle that
    mixes two real cards becomes one group per card instead of a single
    group neither card can label. Within each resulting group the labeling
    rule is unchanged — the suffix is exposed as a display label (last_four)
    only when every row in the group carries the same one, and the group of
    suffix-less rows stays unlabeled: a row without a suffix may belong to
    a different card, so it never borrows another group's label (and the
    multi-card warning in the UI stays). For a cycle identified by a stable
    ID, any row's suffix labels that proven card.
    """
    expenses = spending_rows(drop_neutral_financing(df))
    counted = set(expenses.index)
    cycles = {}
    numbers = {}
    suffixes = defaultdict(set)
    display_suffixes = defaultdict(set)
    display_missing = set()
    skipped = pending = 0
    for index, row in _statement_rows(df):
        provider = _issuer_code(row.get('_provider'))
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
        last = _card_suffix(row.get('ארבע ספרות אחרונות'))
        if identified and last:
            suffixes[number].add(last)
        day = pd.Timestamp(billed).date().isoformat()
        # Display-only suffix for this cycle: the rows' suffix column, or a
        # bare-suffix source ID (a suffix alone is not a stable identity, so
        # such rows stay unidentified above — but the digits can still label
        # the group when every row carries the same ones). A row with no
        # suffix at all vetoes the label for an unidentified cycle: its
        # amount is in the cycle total, and it may be another card's.
        suffix = last
        if not suffix:
            bare = re.fullmatch(r'[*•\s-]*(\d{4})', source)
            if bare:
                suffix = bare.group(1)
        # Grouping: an identified cycle is separated by its stable ID alone.
        # An unidentified cycle has no identity to separate real cards that
        # share owner/provider/billing day, so it also splits by the row's
        # normalized suffix — suffix-less rows group under '' and stay
        # unlabeled via the veto below, exactly as the old single group did.
        group = (owner, provider, number, day, '' if identified else last)
        if suffix:
            display_suffixes[group].add(suffix)
        elif number is None:
            display_missing.add(group)
        cycle = cycles.setdefault(group, {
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
    for key, cycle in cycles.items():
        digits = suffixes[cycle['card']] | display_suffixes[key]
        cycle['last_four'] = (next(iter(digits))
                              if len(digits) == 1 and key not in display_missing else None)
        cycle['rows'].sort(key=lambda item: item['day'], reverse=True)
    return {'skipped': skipped, 'pending': pending,
            'cycles': sorted(cycles.values(), key=lambda entry: entry['billing_date'], reverse=True)}


def settlement_comparisons(scoped, expenses):
    """Compare imported totals by issuer and exact day, without pairing rows.

    An account holder can pay several people's cards. Distinct owners on the
    two sides are expected. Only report arithmetic on complete, unfiltered
    billing groups. Never change inclusion or infer a statement link here.
    """
    if '_settlement_status' not in scoped or not scoped['_settlement_status'].eq('unresolved').any():
        return []
    if not scoped.index.is_unique or '_is_bank_row' not in scoped:
        return []

    debits = defaultdict(int)
    for _, row in _statement_rows(scoped.loc[scoped['_settlement_status'].eq('unresolved')]):
        issuer = _issuer_of_debit(row['תיאור'])
        day = _day(row['תאריך'])
        amount = _cents(row['סכום'])
        if (not issuer or not day or amount is None or amount >= 0
                or _text(row.get('_reconciliation_bank_source')).lower() != 'true'
                or day != _day(row.get('תאריך_חיוב'))):
            return []
        debits[(issuer, day)] -= amount

    issuers = {key[0] for key in debits}
    totals = defaultdict(int)
    included = defaultdict(int)
    owners = defaultdict(set)
    for index, row in _statement_rows(scoped):
        if _text(row['_is_bank_row']).lower() == 'true':
            # Do not compare a mixture of linked and unlinked debits.
            if (row['_settlement_status'] == 'matched_import'
                    and _issuer_of_debit(row['תיאור']) in issuers):
                return []
            continue
        provider = _issuer_code(row.get('_provider'))
        if not provider or _text(row['_is_bank_row']).lower() != 'false':
            return []
        if provider not in issuers:
            continue
        amount = _cents(row['סכום'])
        day = _day(row.get('תאריך_חיוב'))
        if (amount is None or not day or _text(row.get('_billing_date_imputed')).lower() == 'true'
                or _text(row.get('_card_pending')).lower() in ('true', '1')
                or _text(row.get('_billed_currency')).upper() not in ('', 'ILS')):
            return []
        key = provider, day
        totals[key] -= amount
        if index in expenses.index:
            included[key] -= amount
        owner = _text(row.get('_owner'))
        owners[key].add('משותף' if owner == 'joint' else owner)

    # A missing or additional cycle can be a weekend offset, another card,
    # or a separate credit. Do not allocate that difference to another day.
    if totals.keys() != debits.keys():
        return []
    result = []
    for key in sorted(debits, key=lambda item: (item[1], item[0])):
        issuer, day = key
        result.append({
            'issuer': ISSUERS[issuer], 'day': day.isoformat(),
            'detail_owner': next(iter(owners[key])) if len(owners[key]) == 1 else '',
            'bank_cents': debits[key], 'detail_cents': totals[key],
            'included_cents': included[key],
        })
    return result
