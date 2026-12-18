"""Synthetic reproducer: the assertions express source-parity requirements."""
from fastapi.testclient import TestClient
from app.main import app
from app.api.routes import _remove_session


def row(date, desc, amount, *, bill=None, bank=False, provider='max', source='Card A', owner='Owner A', link=None):
    return {'תאריך': date, 'תאריך_חיוב': bill, 'תיאור': desc, 'סכום': amount,
            'קטגוריה': 'שונות', '_is_bank_row': bank, '_owner': owner,
            '_provider': provider, '_source_file': source, '_source_statement_link': link}


def check(rows, expected_expenses, expected_ledger_count):
    with TestClient(app) as c:
        r = c.post('/api/restore-session', json={'transactions': rows})
        assert r.status_code == 200, r.text
        sid = r.json()['session_id']
        try:
            p = {'sessionId': sid, 'month': '05/2026', 'date_type': 'billing'}
            overview = c.get('/api/charts/v2/month-overview', params=p).json()
            ledger = c.get('/api/transactions', params=p).json()
            assert overview['total_expenses'] == ledger['total_expenses']
            assert round(sum(cat['expenses'] for cat in overview['categories']), 2) == overview['total_expenses']
            got = (overview['total_expenses'], ledger['total'])
            expected = (expected_expenses, expected_ledger_count)
            assert got == expected, f'(net expenses, ledger rows): got {got}, expected {expected}'
        finally:
            _remove_session(sid)


def test_unrelated_card_cannot_erase_unmatched_bank_debit():
    # A Max purchase does not cover this Isracard debit: keep the bank entry
    # as unmatched, and do not represent it as issuer-detail-verified.
    check([
        row('2026-04-28', 'Example shop', -30, bill='2026-05-04'),
        row('2026-05-04', 'ישראכרט חיוב', -180, bank=True, provider='bank', source='Bank A'),
    ], 210, 2)


def test_same_day_identical_charges_on_distinct_cards_both_survive():
    check([
        row('2026-04-28', 'Example shop', -30, bill='2026-05-04'),
        row('2026-04-28', 'Example shop', -30, bill='2026-05-04', source='Card B', owner='Owner B'),
    ], 60, 2)


def test_net_statement_is_not_counted_twice_with_bank_debit():
    # Synthetic statement: charges 100, refund 25, posted bank debit 75.
    # The raw bank line stays visible, while expenses include only the net 75.
    check([
        row('2026-04-28', 'Example shop', -100, bill='2026-05-04', provider='isracard'),
        row('2026-05-01', 'Example shop refund', 25, bill='2026-05-04', provider='isracard'),
        row('2026-05-04', 'ישראכרט חיוב', -75, bank=True, provider='bank', source='Bank A'),
    ], 75, 3)


def test_only_explicit_statement_link_can_confirm_an_import_match():
    for link, expected in [(None, 'unresolved'), ('cycle-test-A', 'matched_import')]:
        rows = [row('2026-04-28', 'Example shop', -100, bill='2026-05-04', provider='isracard', link=link),
                row('2026-05-04', 'ישראכרט חיוב', -100, bank=True, provider='bank', source='Bank A', link=link)]
        with TestClient(app) as c:
            sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
            try:
                lines = c.get('/api/transactions', params={'sessionId': sid}).json()['transactions']
                assert [t['_settlement_status'] for t in lines if t['_is_bank_row']] == [expected]
            finally:
                _remove_session(sid)


def test_same_issuer_mismatch_and_wrong_owner_are_not_reported_as_verified():
    rows = [
        row('2026-04-28', 'Example shop', -100, bill='2026-05-04', provider='isracard', owner='Owner B'),
        row('2026-05-04', 'ישראכרט חיוב', -100, bank=True, provider='bank', source='Bank A'),
    ]
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            params = {'sessionId': sid, 'date_type': 'billing', 'month': '05/2026'}
            data = c.get('/api/charts/v2/month-overview', params=params).json()
            assert data['total_expenses'] == 100
            assert data['settlements'] == {'currency': 'ILS', 'matched_import_cents': 0,
                                           'unresolved_cents': 10000, 'bank_only_cents': 0}
            lines = c.get('/api/transactions', params=params).json()['transactions']
            assert any(t['_settlement_status'] == 'unresolved' for t in lines)
        finally:
            _remove_session(sid)


def test_legacy_pin_is_not_copied_to_two_source_distinct_rows():
    from app.services.data_processor import txn_fingerprint
    rows = [
        row('2026-04-28', 'Example shop', -30, bill='2026-05-04'),
        row('2026-04-28', 'Example shop', -30, bill='2026-05-04', source='Card B', owner='Owner B'),
    ]
    old_key = txn_fingerprint(rows[0]['תאריך'], -30, 'Example shop')
    with TestClient(app) as c:
        result = c.post('/api/restore-session', json={'transactions': rows, 'transaction_overrides': [
            {'txn_key': old_key, 'category': 'אירועים ומתנות'},
        ]})
        assert result.status_code == 200
        sid = result.json()['session_id']
        try:
            lines = c.get('/api/transactions', params={'sessionId': sid}).json()['transactions']
            assert len(lines) == 2
            assert not any(t['_locked'] for t in lines)
        finally:
            _remove_session(sid)


def test_reported_bank_outflow_uses_posting_month_and_is_not_added_to_spend():
    rows = [row('2026-04-28', 'Example shop', -80.25, bill='2026-05-04', provider='isracard', link='demo-cycle'),
            row('2026-05-01', 'Example shop refund', 10.01, bill='2026-05-04', provider='isracard', link='demo-cycle'),
            row('2026-05-04', 'ישראכרט חיוב', -70.24, bank=True, provider='bank', source='Bank A', link='demo-cycle'),
            row('2026-05-31', 'Example direct debit', -30.03, bill='2026-06-01', bank=True, provider='bank', source='Bank A'),
            row('2026-05-31', 'Example payroll salary', 500, bank=True, provider='bank', source='Bank A')]
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            params = {'sessionId': sid, 'month': '05/2026'}
            billing = c.get('/api/charts/v2/month-overview', params={**params, 'date_type': 'billing'}).json()
            transaction = c.get('/api/charts/v2/month-overview', params={**params, 'date_type': 'transaction'}).json()
            expected = {'currency': 'ILS', 'posted_debits_cents': 10027, 'issuer_debits_cents': 7024, 'other_debits_cents': 3003}
            assert billing['imported_bank_outflow'] == transaction['imported_bank_outflow'] == expected
            assert billing['total_expenses'] == 70.24
            assert transaction['total_expenses'] == 20.02
            assert billing['total_income'] == transaction['total_income'] == 500
        finally:
            _remove_session(sid)


def test_partial_chart_ledger_and_export_keep_the_same_spending_caveat():
    from io import BytesIO
    from openpyxl import load_workbook

    rows = [row('2026-04-29', 'Example purchase', -80, bill='2026-05-04', provider='isracard'),
            row('2026-05-04', 'ישראכרט חיוב', -100, bank=True, provider='bank', source='Bank A')]
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            params = {'sessionId': sid, 'date_type': 'billing'}
            series = c.get('/api/charts/v2/monthly', params={**params, 'include_income': True}).json()
            assert series['months'] == [{'month': '05/2026', 'amount': 80.0, 'income': 0, 'spending_partial': True}]
            comparison = c.get('/api/charts/v2/category-monthly-comparison', params=params).json()
            # The comparison keeps the partial month with its recorded total
            # and flags it; the ledger/export caveat below is unchanged.
            assert comparison['partial_months'] == ['05/2026']
            assert comparison['months'] == ['05/2026'] and comparison['month_totals'] == {'05/2026': 80.0}
            params['month'] = '05/2026'
            ledger = c.get('/api/transactions', params=params).json()
            assert ledger['spending_partial'] and ledger['total_expenses'] == 80
            workbook = load_workbook(BytesIO(c.get('/api/export', params=params).content))
            summary = list(workbook['פירוט לפי קטגוריה'].values)
            assert summary[0][2] == 'הוצאות (סיכום חלקי)'
            assert len(list(workbook['עסקאות'].values)) == 3
            assert summary[1][2] == 80
            assert sum(row[2] or 0 for row in summary[1:]) == 80
            assert summary[0][4] == 'חיובי בנק מחוץ לסיכום'
            assert summary[-1][4] == 100 and summary[-1][2] is None
        finally:
            _remove_session(sid)


def test_filtered_scope_does_not_hide_partial_state_or_expose_joint_amount():
    from io import BytesIO
    from openpyxl import load_workbook
    rows = [row('2026-04-28', 'Example shop', -80, bill='2026-05-04', provider='isracard'),
            row('2026-05-04', 'ישראכרט חיוב', -100, bank=True, provider='bank', source='Bank A', owner='joint')]
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        scoped = c.post('/api/session/scope', json={'session_id': sid, 'owner': 'Owner A'}).json()['session_id']
        try:
            p = {'sessionId': scoped, 'month': '05/2026', 'date_type': 'billing'}
            overview = c.get('/api/charts/v2/month-overview', params=p).json()
            assert overview['spending_partial'] and overview['settlements']['unresolved_cents'] == 0
            assert not overview.get('imported_bank_outflow')
            april = c.get('/api/charts/v2/month-overview', params={**p, 'month': '04/2026', 'date_type': 'transaction'}).json()
            assert april['spending_partial'] and april['settlements']['unresolved_cents'] == 0
            assert c.get('/api/transactions', params=p).json()['spending_partial']
            chart = c.get('/api/charts/v2/monthly', params={**p, 'include_income': True}).json()['months']
            assert chart[0]['spending_partial']
            for endpoint in ('metrics', 'merchants'):
                data = c.get('/api/' + endpoint, params=p).json()
                assert data['spending_partial']
                assert 'settlements' not in data and 'imported_bank_outflow' not in data
            summary = load_workbook(BytesIO(c.get('/api/export', params=p).content))['פירוט לפי קטגוריה']
            assert summary['C1'].value == 'הוצאות (סיכום חלקי)'
            assert 100 not in [cell for r in summary.values for cell in r]
        finally:
            _remove_session(scoped)
            _remove_session(sid)


def test_same_source_purchases_in_different_billing_cycles_survive_restore():
    with TestClient(app) as c:
        original = row('2026-04-28', 'Example shop', -30, bill='2026-05-04')
        following = {**original, 'תאריך_חיוב': '2026-06-04'}
        result = c.post('/api/restore-session', json={'transactions': [original, following, original]}).json()
        sid = result['session_id']
        try:
            assert result['transaction_count'] == 2
            for month in ('05/2026', '06/2026'):
                p = {'sessionId': sid, 'month': month, 'date_type': 'billing'}
                assert c.get('/api/charts/v2/month-overview', params=p).json()['total_expenses'] == 30
        finally:
            _remove_session(sid)


def test_overlapping_source_row_numbers_do_not_target_multiple_ledger_rows():
    rows = [dict(row('2026-05-04', 'Example shop', -30, bill='2026-05-06'), id=0),
            dict(row('2026-05-04', 'Example shop', -30, bill='2026-05-06', source='Card B'), id=0)]
    with TestClient(app) as c:
        restored = c.post('/api/restore-session', json={'transactions': rows})
        assert restored.status_code == 200
        sid = restored.json()['session_id']
        try:
            params = {'sessionId': sid}
            txns = c.get('/api/transactions', params=params).json()['transactions']
            assert len(txns) == len({t['id'] for t in txns}) == 2
            note = c.post('/api/transactions/note', json={'session_id': sid, 'transaction_id': 0, 'notes': 'Fixture note'})
            assert note.status_code == 200
            assert sum(t['הערות'] == 'Fixture note' for t in c.get('/api/transactions', params=params).json()['transactions']) == 1
        finally:
            _remove_session(sid)


def test_compare_unlinked_cycles_by_date_without_reassigning_joint_debits_or_spending():
    from app.core.constants import FINANCING_CATEGORY
    rows = [
        row('2026-04-05', 'Shop', -99.76, bill='2026-05-02', owner='B', provider='isracard'),
        row('2026-04-06', 'Shop refund', 10.04, bill='2026-05-02', owner='B', provider='isracard'),
        dict(row('2026-04-07', 'Neutral', -20, bill='2026-05-02', owner='B', provider='isracard'),
             קטגוריה=FINANCING_CATEGORY),
        row('2026-05-02', 'ישראכרט חיוב', -100, bank=True, provider='bank', owner='A'),
        row('2026-05-07', 'Merchant', -30.95, bill='2026-05-10', owner='A', provider='isracard'),
        row('2026-05-10', 'ישראכרט חיוב', -25.20, bank=True, provider='bank', owner='A'),
        row('2026-05-11', 'כאל חיוב', -7, bank=True, provider='bank', owner='A'),
    ]
    with TestClient(app) as client:
        base = client.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            params = {'sessionId': base, 'month': '05/2026', 'date_type': 'billing'}
            path = '/api/charts/v2/month-overview'
            overview = client.get(path, params=params).json()
            assert overview['settlement_comparisons'] == [
                {'day': '2026-05-02', 'issuer': 'ישראכרט', 'detail_owner': 'B',
                 'bank_cents': 10000, 'detail_cents': 10972, 'included_cents': 8972},
                {'day': '2026-05-10', 'issuer': 'ישראכרט', 'detail_owner': 'A',
                 'bank_cents': 2520, 'detail_cents': 3095, 'included_cents': 3095},
            ]
            assert overview['spending_partial']
            assert overview['settlements']['unresolved_cents'] == 12520
            assert overview['settlements']['bank_only_cents'] == 700
            assert overview['total_expenses'] == 127.67
            assert client.get('/api/transactions', params=params).json()['total_expenses'] == 127.67
            for filters in [{'owner': 'A'}, {'owner': 'B'}, {'category': 'שונות'}]:
                scoped = client.post('/api/session/scope', json={'session_id': base, **filters}).json()['session_id']
                assert not client.get(path, params=dict(params, sessionId=scoped)).json().get('settlement_comparisons')
            assert not client.get(path, params=dict(params, date_type='transaction')).json()['settlement_comparisons']
        finally:
            _remove_session(base)


def test_day_comparison_cannot_confirm_an_import_or_mix_incompatible_cycles():
    with TestClient(app) as client:
        for changes in [{}, {'תאריך_חיוב': '2026-05-05'}, {'_card_pending': True},
                        {'_billed_currency': 'USD'}, {'_provider': ''}]:
            card = row('2026-04-28', 'Shop', -21, bill='2026-05-04', provider='isracard')
            debit = row('2026-05-04', 'ישראכרט חיוב', -21, bank=True, provider='bank')
            sid = client.post('/api/restore-session', json={'transactions': [{**card, **changes}, debit]}).json()['session_id']
            try:
                params = {'sessionId': sid, 'month': '05/2026', 'date_type': 'billing'}
                data = client.get('/api/charts/v2/month-overview', params=params).json()
                if changes:
                    assert not data.get('settlement_comparisons')
                else:
                    assert data['settlement_comparisons'][0]['bank_cents'] == 2100
                    assert data['settlement_comparisons'][0]['detail_cents'] == 2100
                    assert data['spending_partial']
                    assert data['settlements']['matched_import_cents'] == 0
            finally:
                _remove_session(sid)


def test_card_issuer_alias_does_not_double_count_a_bank_debit():
    rows = [row('2026-05-02', 'Shop', -102.22, bill='2026-05-10', provider='visaCal'),
            row('2026-05-10', 'כאל חיוב', -100, bank=True, provider='bank')]
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            p = dict(sessionId=sid, month='05/2026', date_type='billing')
            data = c.get('/api/charts/v2/month-overview', params=p).json()
            assert data['total_expenses'] == 102.22
            assert data['settlements']['unresolved_cents'] == 10000
            assert data['settlement_comparisons'][0]['detail_cents'] == 10222
            assert c.get('/api/card-statements', params=p).json()['cycles'][0]['issuer'] == 'כאל'
        finally:
            _remove_session(sid)


def _cash_advance_rows(advance_debit_2=-307.90):
    # Mor's December 2026 Isracard cycle: detail net 7,792.21 including two
    # cash advances the bank debited separately, days after each withdrawal.
    return [
        row('2026-11-15', 'Example shop', -7000, bill='2026-12-10', provider='isracard'),
        row('2026-11-18', 'Example grocery', -284.31, bill='2026-12-10', provider='isracard'),
        dict(row('2026-11-20', 'משיכת מזומנים', -200, bill='2026-12-10', provider='isracard'),
             קטגוריה='משיכת מזומן'),
        dict(row('2026-11-24', 'משיכת מזומנים', -307.90, bill='2026-12-10', provider='isracard'),
             קטגוריה='משיכת מזומן'),
        row('2026-12-10', 'ישראכרט חיוב', -7284.31, bank=True, provider='bank', source='Bank A'),
        row('2026-11-23', 'ישראכרט חיוב', -200, bank=True, provider='bank', source='Bank A'),
        row('2026-11-25', 'ישראכרט חיוב', advance_debit_2, bank=True, provider='bank', source='Bank A'),
    ]


def test_separately_billed_cash_advances_reconcile_the_cycle():
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': _cash_advance_rows()}).json()['session_id']
        try:
            lines = c.get('/api/transactions', params={'sessionId': sid}).json()['transactions']
            bank_lines = [t for t in lines if t['_is_bank_row']]
            assert len(bank_lines) == 3
            assert {t['_settlement_status'] for t in bank_lines} == {'matched_import'}
            assert not any(t['_spending_partial_source'] for t in lines)
            p = {'sessionId': sid, 'month': '12/2026', 'date_type': 'billing'}
            overview = c.get('/api/charts/v2/month-overview', params=p).json()
            # The bank rows stay out of expenses; the card detail is spent once.
            assert overview['total_expenses'] == 7792.21
            assert overview['settlements']['matched_import_cents'] == 728431
            assert overview['settlements']['unresolved_cents'] == 0
            # Bank total for the cycle (monthly debit + separate debits) now
            # equals the detail, so no comparison gap is reported.
            assert not overview.get('settlement_comparisons')
            assert not overview.get('spending_partial')
        finally:
            _remove_session(sid)


def test_advance_debit_off_by_a_cent_leaves_the_cycle_unresolved():
    rows = _cash_advance_rows(advance_debit_2=-307.91)
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            lines = c.get('/api/transactions', params={'sessionId': sid}).json()['transactions']
            bank_lines = [t for t in lines if t['_is_bank_row']]
            assert not any(t['_settlement_status'] == 'matched_import' for t in bank_lines)
            monthly = next(t for t in bank_lines if t['סכום'] == -7284.31)
            assert monthly['_settlement_status'] == 'unresolved'
            p = {'sessionId': sid, 'month': '12/2026', 'date_type': 'billing'}
            overview = c.get('/api/charts/v2/month-overview', params=p).json()
            assert overview['settlements']['matched_import_cents'] == 0
            assert overview['settlements']['unresolved_cents'] == 728431
            assert overview['settlement_comparisons'][0]['detail_cents'] == 779221
            assert overview['settlement_comparisons'][0]['bank_cents'] == 728431
        finally:
            _remove_session(sid)


def test_one_advance_debit_cannot_close_two_cycles():
    rows = [
        row('2026-12-05', 'Example shop', -1000, bill='2026-12-10', provider='isracard', source='Card A'),
        dict(row('2026-12-08', 'משיכת מזומנים', -200, bill='2026-12-10', provider='isracard', source='Card A'),
             קטגוריה='משיכת מזומן'),
        row('2026-12-06', 'Example shop', -500, bill='2027-01-10', provider='isracard', source='Card B'),
        dict(row('2026-12-09', 'משיכת מזומנים', -200, bill='2027-01-10', provider='isracard', source='Card B'),
             קטגוריה='משיכת מזומן'),
        row('2026-12-10', 'ישראכרט חיוב', -1000, bank=True, provider='bank', source='Bank A'),
        row('2027-01-10', 'ישראכרט חיוב', -500, bank=True, provider='bank', source='Bank A'),
        row('2026-12-11', 'ישראכרט חיוב', -200, bank=True, provider='bank', source='Bank A'),
    ]
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            lines = c.get('/api/transactions', params={'sessionId': sid}).json()['transactions']
            bank_lines = [t for t in lines if t['_is_bank_row']]
            assert len(bank_lines) == 3
            # The single 200 debit sits in both withdrawals' windows; claiming
            # it for either cycle would be a guess, so neither cycle settles.
            assert {t['_settlement_status'] for t in bank_lines} == {'unresolved'}
        finally:
            _remove_session(sid)


def _bank_statuses(rows):
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            lines = c.get('/api/transactions', params={'sessionId': sid}).json()['transactions']
            return [(t['סכום'], t['_settlement_status']) for t in lines if t['_is_bank_row']]
        finally:
            _remove_session(sid)


def test_cash_advances_do_not_pair_with_another_owners_debits():
    rows = [{**t, '_owner': 'Owner B'} if t['_is_bank_row'] else t
            for t in _cash_advance_rows()]
    statuses = _bank_statuses(rows)
    assert statuses
    assert not any(s == 'matched_import' for _, s in statuses)
    assert dict(statuses)[-7284.31] == 'unresolved'


def test_cash_advances_pair_with_joint_account_debits():
    # The paying account is joint; a joint owner is compatible with either
    # spouse's card, so the cycle still settles.
    rows = [{**t, '_owner': 'joint'} if t['_is_bank_row'] else t
            for t in _cash_advance_rows()]
    assert {s for _, s in _bank_statuses(rows)} == {'matched_import'}


def test_cash_advances_do_not_pair_with_another_cards_debits():
    rows = []
    for t in _cash_advance_rows():
        t = dict(t)
        t['ארבע ספרות אחרונות'] = '9688' if t['_is_bank_row'] else '2478'
        rows.append(t)
    statuses = _bank_statuses(rows)
    assert not any(s == 'matched_import' for _, s in statuses)
    assert dict(statuses)[-7284.31] == 'unresolved'


def test_one_advance_with_two_candidate_debits_stays_unresolved():
    rows = _cash_advance_rows()
    rows.append(row('2026-11-26', 'ישראכרט חיוב', -200, bank=True, provider='bank', source='Bank A'))
    statuses = _bank_statuses(rows)
    assert len(statuses) == 4
    assert not any(s == 'matched_import' for _, s in statuses)


def test_advance_debit_candidate_for_another_cycle_blocks_settlement():
    rows = [
        # Cycle A is complete on its own: advance 200 + remainder 1000.
        row('2026-12-05', 'Example shop', -1000, bill='2026-12-10', provider='isracard', source='Card A'),
        dict(row('2026-12-08', 'משיכת מזומנים', -200, bill='2026-12-10', provider='isracard', source='Card A'),
             קטגוריה='משיכת מזומן'),
        # Cycle B's advance could equally own the single 200 debit, but B has
        # no monthly debit of its own, so B alone could never settle — its
        # candidacy still makes the 200 debit ambiguous for A.
        row('2026-12-06', 'Example shop', -500, bill='2027-01-10', provider='isracard', source='Card A'),
        dict(row('2026-12-09', 'משיכת מזומנים', -200, bill='2027-01-10', provider='isracard', source='Card A'),
             קטגוריה='משיכת מזומן'),
        row('2026-12-10', 'ישראכרט חיוב', -1000, bank=True, provider='bank', source='Bank A'),
        row('2026-12-11', 'ישראכרט חיוב', -200, bank=True, provider='bank', source='Bank A'),
    ]
    assert {s for _, s in _bank_statuses(rows)} == {'unresolved'}


def test_advance_candidate_of_a_remainderless_cycle_blocks_settlement():
    rows = [
        # Cycle A is complete on its own: advance 200 + remainder 1000.
        row('2026-12-05', 'Example shop', -1000, bill='2026-12-10', provider='isracard', source='Card A'),
        dict(row('2026-12-08', 'משיכת מזומנים', -200, bill='2026-12-10', provider='isracard', source='Card A'),
             קטגוריה='משיכת מזומן'),
        # Cycle B's advance could equally own the single 200 debit, but a
        # refund offsets it, so B has no remainder and could never settle —
        # its candidacy still makes the 200 debit ambiguous for A.
        dict(row('2026-12-09', 'משיכת מזומנים', -200, bill='2027-01-10', provider='isracard', source='Card A'),
             קטגוריה='משיכת מזומן'),
        row('2026-12-09', 'Example refund', 200, bill='2027-01-10', provider='isracard', source='Card A'),
        row('2026-12-10', 'ישראכרט חיוב', -1000, bank=True, provider='bank', source='Bank A'),
        row('2026-12-11', 'ישראכרט חיוב', -200, bank=True, provider='bank', source='Bank A'),
    ]
    assert {s for _, s in _bank_statuses(rows)} == {'unresolved'}


def test_remainder_candidate_of_an_incomplete_cycle_blocks_settlement():
    rows = [
        # Cycle A is complete on its own: advance 200 + remainder 500.
        row('2026-12-05', 'Example shop', -500, bill='2026-12-10', provider='isracard', source='Card A'),
        dict(row('2026-12-08', 'משיכת מזומנים', -200, bill='2026-12-10', provider='isracard', source='Card A'),
             קטגוריה='משיכת מזומן'),
        # Cycle B's remainder is also 500 and the same 500 debit sits in its
        # billing window, but B's own advance debit is missing, so B could
        # never settle — the shared remainder candidacy still blocks A.
        row('2026-12-06', 'Example shop', -500, bill='2026-12-12', provider='isracard', source='Card A'),
        dict(row('2026-12-09', 'משיכת מזומנים', -100, bill='2026-12-12', provider='isracard', source='Card A'),
             קטגוריה='משיכת מזומן'),
        row('2026-12-10', 'ישראכרט חיוב', -500, bank=True, provider='bank', source='Bank A'),
        row('2026-12-11', 'ישראכרט חיוב', -200, bank=True, provider='bank', source='Bank A'),
    ]
    assert {s for _, s in _bank_statuses(rows)} == {'unresolved'}


def test_empty_or_unrelated_scope_never_reports_another_owners_partial_months():
    rows = [row('2026-04-29', 'Example purchase', -80, bill='2026-05-04', provider='isracard'),
            row('2026-05-04', 'ישראכרט חיוב', -100, bank=True, provider='bank', source='Bank A', owner='joint'),
            row('2026-06-29', 'Other purchase', -11, bill='2026-06-29', owner='Other')]
    with TestClient(app) as client:
        sid = client.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            for owner, expected in [('Absent', []), ('Other', [dict(month='06/2026', amount=11, income=0)])]:
                scoped = client.post('/api/session/scope', json=dict(session_id=sid, owner=owner)).json()['session_id']
                try:
                    for basis in ('billing', 'transaction'):
                        params = dict(sessionId=scoped, date_type=basis, include_income=True)
                        monthly = client.get('/api/charts/v2/monthly', params=params).json()
                        assert monthly['months'] == expected
                    for endpoint in ('metrics', 'merchants'):
                        assert not client.get('/api/' + endpoint, params=params).json().get('spending_partial')
                finally:
                    _remove_session(scoped)
        finally:
            _remove_session(sid)
