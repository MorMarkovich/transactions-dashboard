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
            assert comparison['partial_months'] == ['05/2026'] and not comparison['months']
            params['month'] = '05/2026'
            ledger = c.get('/api/transactions', params=params).json()
            assert ledger['spending_partial'] and ledger['total_expenses'] == 80
            workbook = load_workbook(BytesIO(c.get('/api/export', params=params).content))
            summary = list(workbook['פירוט לפי קטגוריה'].values)
            assert summary[0][2] == 'הוצאות (סיכום חלקי)'
            assert len(list(workbook['עסקאות'].values)) == 3
            assert summary[1][2] == 80
            assert summary[-1][2] == 100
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
