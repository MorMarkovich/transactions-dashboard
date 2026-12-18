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


# Card-side cash advances carry the settled category 'משיכת מזומן' (the
# constants keyword list) or the issuer's own withdrawal wording.
_CASH_WITHDRAWAL_CATEGORY = 'משיכת מזומן'
_CASH_WITHDRAWAL_TEXT = re.compile(
    r'משיכת מזומנ|כספומט|בנקומט|cash\s+withdrawal|\batm\b', re.I)
# A separately-billed advance posts within days of the withdrawal; the
# monthly debit posts on (or just after) the cycle's billing date.
_ADVANCE_WINDOW_DAYS = 7
_REMAINDER_WINDOW_DAYS = (-3, 7)


def _is_cash_withdrawal(row):
    if _text(row.get('קטגוריה')) == _CASH_WITHDRAWAL_CATEGORY:
        return True
    return bool(_CASH_WITHDRAWAL_TEXT.search(_text(row.get('תיאור'))))


# A joint bank account pays both spouses' cards, so a joint/shared owner on
# either side is compatible with any personal owner; two different personal
# owners are not.
_JOINT_OWNERS = {'joint', 'משותף'}


def _owners_compatible(bank_owner, group_owner):
    bank_key = _text(bank_owner).lower()
    group_key = _text(group_owner).lower()
    if not bank_key or not group_key:
        return True
    if bank_key in _JOINT_OWNERS or group_key in _JOINT_OWNERS:
        return True
    return bank_key == group_key


def _suffix_key(value):
    """Normalize a card suffix ('2478', 2478.0, '****2478') or return ''."""
    text = _text(value)
    if re.fullmatch(r'\d+\.0+', text):
        text = text.split('.')[0]
    match = re.fullmatch(r'[*•\s-]*(\d{4})', text)
    return match.group(1) if match else ''


def _account_compatible(entry, group):
    """Whether a bank debit may belong to a card cycle's account at all.

    entry: (idx, issuer, owner, currency, billed, booked, amount, link,
    source_id, suffix); group: (provider, billed, owner, source, source_id,
    suffix, link, currency). Identity fields constrain the match only where
    both sides carry them: owner (with joint/shared compatible with any
    personal owner), statement link, stable card source ID, and card suffix.
    """
    if not _owners_compatible(entry[2], group[2]):
        return False
    if entry[7] and group[6] and entry[7] != group[6]:
        return False
    entry_suffix = _suffix_key(entry[9]) or _suffix_key(entry[8])
    group_suffix = _suffix_key(group[5]) or _suffix_key(group[4])
    if entry_suffix and group_suffix and entry_suffix != group_suffix:
        return False
    if (entry[8] and group[4] and not _suffix_key(entry[8])
            and not _suffix_key(group[4]) and entry[8] != group[4]):
        return False
    return True


def _pair_advances(advances, pool):
    """Pair each advance with a distinct, equal bank debit posted after it.

    advances: [(amount_cents, booked_day)]; pool: bank tuples. Returns the
    chosen bank-row indices, or None unless the pairing is exact: for every
    distinct amount, the debits landing in the advances' windows must number
    exactly as many as the advances themselves, so nothing is guessed.
    """
    chosen = []
    for amount in sorted({amount for amount, _ in advances}):
        days = sorted(day for value, day in advances if value == amount)
        in_window = [entry for entry in pool if entry[6] == amount and entry[5] is not None
                     and any(0 <= (entry[5] - day).days <= _ADVANCE_WINDOW_DAYS for day in days)]
        if len(in_window) != len(days):
            return None
        available = sorted(in_window, key=lambda entry: entry[5])
        for day in days:
            pick = next((entry for entry in available
                         if 0 <= (entry[5] - day).days <= _ADVANCE_WINDOW_DAYS), None)
            if pick is None:
                return None
            available.remove(pick)
            chosen.append(pick[0])
    return chosen


def _match_cash_advance_cycles(statuses, bank, groups, advances_by_group, settled_groups):
    """Settle cycles whose cash advances the bank debited separately.

    Issuers bill a cash advance on its own bank debit, outside the cycle's
    monthly debit, so the monthly debit alone never covers the cycle total.
    A cycle settles here only when every advance in it pairs with a distinct
    equal debit and exactly one further debit covers the exact remainder
    near the billing date. Any ambiguity — a missing debit, a competing
    cycle claiming the same debit — leaves every row as it was. Debits are
    first restricted to the cycle's own account (owner/card identity, see
    _account_compatible), and a debit that is even a *candidate* for another
    cycle — as an advance pairing or as its remainder — settles nothing:
    candidacy across cycles is ambiguity, not just an actual double claim.
    """
    pool_by_issuer = defaultdict(list)
    for entry in bank:
        if statuses.get(entry[0]) != 'matched_import':
            pool_by_issuer[entry[1]].append(entry)
    eligible = {}
    candidate_groups = defaultdict(set)
    for group, advances in advances_by_group.items():
        if group in settled_groups or group[-1] != 'ILS':
            continue
        if any(day is None for _, day in advances):
            continue
        pool = [entry for entry in pool_by_issuer.get(group[0], [])
                if _account_compatible(entry, group)]
        # Candidacy is registered for every cycle that could own a debit —
        # including cycles that can never settle on their own (no positive
        # remainder, an advance with no pairing debit). A debit another cycle
        # could own is ambiguous for the claiming cycle even when the other
        # cycle's own evidence is incomplete.
        for amount, day in advances:
            for entry in pool:
                if (entry[6] == amount and entry[5] is not None
                        and 0 <= (entry[5] - day).days <= _ADVANCE_WINDOW_DAYS):
                    candidate_groups[entry[0]].add(group)
        remainder = -sum(groups[group]) - sum(amount for amount, _ in advances)
        if remainder <= 0:
            continue
        eligible[group] = (advances, remainder, pool)
        billed = group[1]
        for entry in pool:
            if (entry[6] == remainder and entry[5] is not None
                    and _REMAINDER_WINDOW_DAYS[0] <= (entry[5] - billed).days <= _REMAINDER_WINDOW_DAYS[1]):
                candidate_groups[entry[0]].add(group)
    proposals = {}
    for group, (advances, remainder, pool) in eligible.items():
        chosen = _pair_advances(advances, pool)
        if chosen is None:
            continue
        billed = group[1]
        rest = [entry for entry in pool if entry[6] == remainder and entry[0] not in chosen
                and entry[5] is not None
                and _REMAINDER_WINDOW_DAYS[0] <= (entry[5] - billed).days <= _REMAINDER_WINDOW_DAYS[1]]
        for entry in rest:
            candidate_groups[entry[0]].add(group)
        proposals[group] = (chosen, rest)
    claims = defaultdict(set)
    plans = {}
    for group, (chosen, rest) in proposals.items():
        if len(rest) != 1:
            continue
        plan = [*chosen, rest[0][0]]
        if any(len(candidate_groups[idx]) > 1 for idx in plan):
            continue
        plans[group] = plan
        for idx in plan:
            claims[idx].add(group)
    for plan in plans.values():
        if all(len(claims[idx]) == 1 for idx in plan):
            for idx in plan:
                statuses[idx] = 'matched_import'


def classify_settlements(df):
    """Classify source debit rows without dropping them.

    A preserved, shared statement-link reference can establish an exact
    import-side match. One guarded exception: a cycle whose cash advances
    were debited separately by the bank also settles, when every advance
    pairs with a distinct equal debit and one further debit covers the
    exact remainder (see _match_cash_advance_cycles). Coincidental equal
    amounts otherwise remain unresolved.
    """
    df['_settlement_status'] = ''
    df['_reconciliation_bank_source'] = False
    df['_spending_partial_source'] = False
    if not {'תיאור', 'סכום', 'תאריך'}.issubset(df.columns):
        return
    groups = defaultdict(list)
    group_rows = defaultdict(list)
    advances = defaultdict(list)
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
                bank.append((i, issuer, owner, currency, billed, booked, -amount, cycle_link,
                             source_id, card_suffix))
        elif not (pd.notna(pending) and pending == True):
            if provider in _ISSUERS and billed:
                group = (provider, billed, owner, source, source_id, card_suffix, cycle_link, currency)
                groups[group].append(amount)
                group_rows[group].append(i)
                if amount < 0 and _is_cash_withdrawal(row):
                    advances[group].append((-amount, booked))
            elif not provider and billed and currency == 'ILS':
                untagged_card_dates[billed].append(i)
    candidates = {}
    use_counts = defaultdict(int)
    for i, issuer, owner, currency, billed, booked, amount, cycle_link, _src_id, _suffix in bank:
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
    statuses = {}
    for i, (key, overlaps, untagged) in candidates.items():
        statuses[i] = ('matched_import' if key and use_counts[key] == 1 else
                       'unresolved' if overlaps or untagged else 'bank_only')
    _match_cash_advance_cycles(
        statuses, bank, groups, advances,
        {key for key, _, _ in candidates.values() if key and use_counts[key] == 1})
    for i, (key, overlaps, untagged) in candidates.items():
        status = statuses[i]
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
