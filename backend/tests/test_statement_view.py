from fastapi.testclient import TestClient
from app.api.routes import _remove_session, sessions
from app.main import app
import pandas as pd


def row(amount, merchant, **extra):
    return {'תאריך': '2026-06-20', 'תאריך_חיוב': '2026-07-03', 'תיאור': merchant,
            'קטגוריה': 'שונות', 'סכום': amount, '_provider': 'isracard',
            '_is_bank_row': False, '_owner': 'A', '_source_file': 'issuer',
            'ארבע ספרות אחרונות': '1234', **extra}


def test_card_cycles_separate_owner_source_and_period_and_preserve_unknowns():
    rows = [row(-99.91, 'Buy', _card_source_id='stable-a'),
            row(20.01, 'Return', _card_source_id='stable-a'),
            row(-45, 'Other card', _card_source_id='stable-b'),
            row(-12, 'Other owner', _card_source_id='stable-a', _owner='B'),
            row(-5, 'Different date', _card_source_id='stable-a', תאריך_חיוב='2026-08-03'),
            row(-4, 'Missing ID'), row(-6, 'Only suffix', _card_source_id='1234'),
            row(-10, 'No date', תאריך_חיוב=None),
            row(-70, 'Not posted', _card_pending=True),
            row(-30, 'Foreign', _billed_currency='USD'),
            row(-40, 'At bank', _is_bank_row=True, _provider='discount')]
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            before = sessions[sid].copy(deep=True)
            result = c.get('/api/card-statements', params={'sessionId': sid}).json()
            assert result['skipped'] == 2 and result['pending'] == 1
            assert len(result['cycles']) == 5
            aug, *july = result['cycles']
            assert aug['card'] == july[0]['card']
            assert len({entry['card'] for entry in july}) == 4
            assert july[0]['charges_cents'] == 9991 and july[0]['credits_cents'] == 2001
            assert july[0]['spending_cents'] == 7990
            # Unidentified group, but every row agrees on suffix 1234 (via the
            # suffix column and a bare-suffix source ID), so it labels the cycle.
            assert july[-1]['card'] is None and july[-1]['last_four'] == '1234'
            assert july[-1]['charges_cents'] == 1000
            assert 'stable-a' not in str(result)
            pd.testing.assert_frame_equal(before, sessions[sid])
        finally:
            _remove_session(sid)


def test_unidentified_cycle_suffix_label_requires_unanimous_suffix():
    # No stable source ID at all: the cycle key carries each row's
    # normalized suffix, so an unidentified cycle splits per card and each
    # split group is unanimous by construction and labels itself. Two cards
    # billed in the same cycle therefore yield two labeled groups instead of
    # one mixed group no card could claim.
    rows = [row(-10, 'One card', **{'ארבע ספרות אחרונות': '2478'}),
            row(-20, 'Same card', **{'ארבע ספרות אחרונות': '2478'}),
            row(-30, 'Other owner', _owner='B', **{'ארבע ספרות אחרונות': '9688'}),
            row(-40, 'Mixed A', _owner='C', **{'ארבע ספרות אחרונות': '1111'}),
            row(-50, 'Mixed B', _owner='C', **{'ארבע ספרות אחרונות': '2222'})]
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            result = c.get('/api/card-statements', params={'sessionId': sid}).json()
            by_owner = {}
            for cycle in result['cycles']:
                by_owner.setdefault(cycle['owner'], []).append(cycle)
            assert len(by_owner['A']) == 1
            assert by_owner['A'][0]['card'] is None and by_owner['A'][0]['last_four'] == '2478'
            assert by_owner['A'][0]['charges_cents'] == 3000
            assert len(by_owner['B']) == 1 and by_owner['B'][0]['last_four'] == '9688'
            # Owner C's two cards split into one labeled group per suffix;
            # no amount is lost or double-counted by the split.
            c_by_suffix = {cycle['last_four']: cycle for cycle in by_owner['C']}
            assert set(c_by_suffix) == {'1111', '2222'}
            assert all(cycle['card'] is None for cycle in by_owner['C'])
            assert c_by_suffix['1111']['charges_cents'] == 4000
            assert c_by_suffix['2222']['charges_cents'] == 5000
            assert sum(cycle['charges_cents'] for cycle in by_owner['C']) == 9000
        finally:
            _remove_session(sid)


def test_cycle_suffix_label_survives_real_stored_formats_and_missing_rows():
    # Real stored rows are inconsistent: bank-sync stamps the suffix as a
    # string of digits, legacy rows may carry a JSON number (which pandas
    # widens to a float — 2478.0 — as soon as any row in the column is
    # missing) or a masked string, and many rows carry no suffix at all.
    # Grouping keys on the NORMALIZED suffix, so every stored format of the
    # same card lands in one group and labels it; a suffix-less row forms
    # its own unlabeled group (it may be another card's) instead of vetoing
    # the labeled rows, and conflicting suffixes split per card.
    numeric = row(-10, 'Numeric suffix', **{'ארבע ספרות אחרונות': 2478})
    numeric_two = row(-20, 'Numeric suffix two', **{'ארבע ספרות אחרונות': '2478'})
    missing = row(-25, 'No suffix stored', _owner='D')
    del missing['ארבע ספרות אחרונות']
    partial = row(-15, 'Partial suffix', _owner='E', **{'ארבע ספרות אחרונות': '2478'})
    partial_missing = row(-5, 'Partial missing', _owner='E')
    del partial_missing['ארבע ספרות אחרונות']
    masked = row(-30, 'Masked suffix', _owner='B', **{'ארבע ספרות אחרונות': '****9688'})
    conflict_a = row(-40, 'Conflict A', _owner='C', **{'ארבע ספרות אחרונות': 2478})
    conflict_b = row(-50, 'Conflict B', _owner='C', **{'ארבע ספרות אחרונות': '1111'})
    rows = [numeric, numeric_two, missing, partial, partial_missing,
            masked, conflict_a, conflict_b]
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            result = c.get('/api/card-statements', params={'sessionId': sid}).json()
            by_owner = {}
            for cycle in result['cycles']:
                by_owner.setdefault(cycle['owner'], []).append(cycle)
            # Numeric and string forms of 2478 normalize into one group.
            assert len(by_owner['A']) == 1
            assert by_owner['A'][0]['last_four'] == '2478'
            assert by_owner['A'][0]['charges_cents'] == 3000
            assert len(by_owner['B']) == 1 and by_owner['B'][0]['last_four'] == '9688'
            # Conflicting suffixes split into one labeled group per card.
            c_by_suffix = {cycle['last_four']: cycle for cycle in by_owner['C']}
            assert set(c_by_suffix) == {'2478', '1111'}
            assert c_by_suffix['2478']['charges_cents'] == 4000
            assert c_by_suffix['1111']['charges_cents'] == 5000
            assert sum(cycle['charges_cents'] for cycle in by_owner['C']) == 9000
            # An owner whose rows all lack a suffix keeps one unlabeled group.
            assert len(by_owner['D']) == 1 and by_owner['D'][0]['last_four'] is None
            assert by_owner['D'][0]['charges_cents'] == 2500
            # One suffixed row + one without: the suffixed row labels its
            # own group; the suffix-less row stands alone, unlabeled, and
            # the combined total is preserved.
            e_by_suffix = {cycle['last_four']: cycle for cycle in by_owner['E']}
            assert set(e_by_suffix) == {'2478', None}
            assert e_by_suffix['2478']['charges_cents'] == 1500
            assert e_by_suffix[None]['charges_cents'] == 500
            assert sum(cycle['charges_cents'] for cycle in by_owner['E']) == 2000
        finally:
            _remove_session(sid)


def test_shelly_december_cycle_labels_once_every_row_carries_her_suffix():
    # Shelly's real December 2026 cycle shape (billing 02/12): after the
    # bank-sync account-suffix inheritance, every row — including the
    # imported ₪39.90 grocery row the scraper feed does not reproduce —
    # carries '9688', so the cycle is a single group labeled 9688. The same
    # shape with that row still suffix-less no longer loses the label: the
    # stamped rows form their own 9688 group, and the orphan — which may be
    # another card's — stands in its own unlabeled group. A genuinely
    # mixed-suffix cycle likewise splits into one labeled group per card.
    def shelly(amount, merchant, **extra):
        fields = {'_owner': 'שלי', 'תאריך': '2026-11-20',
                  'תאריך_חיוב': '2026-12-02', 'ארבע ספרות אחרונות': '9688'}
        fields.update(extra)
        return row(amount, merchant, **fields)
    orphan = shelly(-39.90, 'מחסני השוק- ז\'בוטינס', תאריך='2026-11-12')
    stamped = [shelly(-350, 'סופר'), orphan, shelly(1800, 'זיכוי')]
    unstamped_orphan = dict(orphan)
    del unstamped_orphan['ארבע ספרות אחרונות']
    unstamped = [shelly(-350, 'סופר'), unstamped_orphan, shelly(1800, 'זיכוי')]
    mixed = [row(-10, 'Card one', _owner='C', **{'ארבע ספרות אחרונות': '9688'}),
             row(-20, 'Card two', _owner='C', **{'ארבע ספרות אחרונות': '1111'})]
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': stamped}).json()['session_id']
        try:
            result = c.get('/api/card-statements', params={'sessionId': sid}).json()
            assert len(result['cycles']) == 1
            cycle = result['cycles'][0]
            assert cycle['owner'] == 'שלי' and cycle['billing_date'] == '2026-12-02'
            assert cycle['card'] is None and cycle['last_four'] == '9688'
            assert cycle['charges_cents'] == 38990 and cycle['credits_cents'] == 180000
        finally:
            _remove_session(sid)
        sid = c.post('/api/restore-session', json={'transactions': unstamped}).json()['session_id']
        try:
            result = c.get('/api/card-statements', params={'sessionId': sid}).json()
            assert len(result['cycles']) == 2
            by_suffix = {cycle['last_four']: cycle for cycle in result['cycles']}
            main = by_suffix['9688']
            assert main['owner'] == 'שלי' and main['billing_date'] == '2026-12-02'
            assert main['card'] is None
            assert main['charges_cents'] == 35000 and main['credits_cents'] == 180000
            orphan_group = by_suffix[None]
            assert orphan_group['card'] is None and len(orphan_group['rows']) == 1
            assert orphan_group['charges_cents'] == 3990
            assert orphan_group['rows'][0]['merchant'] == 'מחסני השוק- ז\'בוטינס'
            # No amount is lost or double-counted by the split.
            assert sum(cycle['charges_cents'] for cycle in result['cycles']) == 38990
            assert sum(cycle['credits_cents'] for cycle in result['cycles']) == 180000
        finally:
            _remove_session(sid)
        sid = c.post('/api/restore-session', json={'transactions': mixed}).json()['session_id']
        try:
            result = c.get('/api/card-statements', params={'sessionId': sid}).json()
            assert len(result['cycles']) == 2
            assert result['cycles'][0]['last_four'] == '9688'
            assert result['cycles'][0]['charges_cents'] == 1000
            assert result['cycles'][1]['last_four'] == '1111'
            assert result['cycles'][1]['charges_cents'] == 2000
        finally:
            _remove_session(sid)


def test_cycle_suffix_label_survives_float_widened_suffix_column():
    # When every stored suffix is a JSON number or absent, pandas widens
    # the column to float: 2478 arrives as 2478.0 and must still label.
    def bare(amount, merchant, **extra):
        r = row(amount, merchant, **extra)
        if 'ארבע ספרות אחרונות' not in extra:
            del r['ארבע ספרות אחרונות']
        return r
    rows = [bare(-10, 'A one', **{'ארבע ספרות אחרונות': 2478}),
            bare(-20, 'A two', **{'ארבע ספרות אחרונות': 2478}),
            bare(-30, 'B one', _owner='B', **{'ארבע ספרות אחרונות': 9688}),
            bare(-40, 'B two', _owner='B', **{'ארבע ספרות אחרונות': 9688}),
            # A suffix-less row elsewhere is what widens the column to float.
            bare(-50, 'C no suffix', _owner='C')]
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            result = c.get('/api/card-statements', params={'sessionId': sid}).json()
            by_owner = {cycle['owner']: cycle for cycle in result['cycles']}
            assert by_owner['A']['last_four'] == '2478'
            assert by_owner['B']['last_four'] == '9688'
            assert by_owner['C']['last_four'] is None
        finally:
            _remove_session(sid)


def test_unidentified_cycle_splits_by_suffix_so_each_real_card_labels():
    # Shelly's real December 2026 cycle (billing 02/12, no stable source ID):
    # 47 rows carry her card's suffix 9688 and one genuine ₪39.90 grocery
    # charge was made on a second card, suffix 7934. Grouping by suffix
    # yields one group per card, each labeled by its own suffix, instead of
    # a single mixed group the minority card vetoes into "ללא מזהה כרטיס".
    def shelly(amount, merchant, suffix, **extra):
        fields = {'_owner': 'שלי', 'תאריך': '2026-11-20',
                  'תאריך_חיוב': '2026-12-02', 'ארבע ספרות אחרונות': suffix}
        fields.update(extra)
        return row(amount, merchant, **fields)
    rows = [shelly(-100, f'Charge {n}', '9688') for n in range(47)]
    rows.append(shelly(-39.90, 'מחסני השוק- ז\'בוטינס', '7934', תאריך='2026-11-12'))
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            result = c.get('/api/card-statements', params={'sessionId': sid}).json()
            assert len(result['cycles']) == 2
            by_suffix = {cycle['last_four']: cycle for cycle in result['cycles']}
            main = by_suffix['9688']
            assert main['card'] is None and main['owner'] == 'שלי'
            assert main['billing_date'] == '2026-12-02'
            assert len(main['rows']) == 47 and main['charges_cents'] == 470000
            second = by_suffix['7934']
            assert second['card'] is None and len(second['rows']) == 1
            assert second['charges_cents'] == 3990
            assert second['rows'][0]['merchant'] == 'מחסני השוק- ז\'בוטינס'
            # No amount is lost or double-counted by the split.
            assert sum(cycle['charges_cents'] for cycle in result['cycles']) == 473990
        finally:
            _remove_session(sid)


def test_unidentified_uniform_suffix_cycle_stays_one_labeled_group():
    rows = [row(-10, 'One', **{'ארבע ספרות אחרונות': '2478'}),
            row(-20, 'Two', **{'ארבע ספרות אחרונות': '2478'}),
            row(5, 'Refund', **{'ארבע ספרות אחרונות': '2478'})]
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            result = c.get('/api/card-statements', params={'sessionId': sid}).json()
            assert len(result['cycles']) == 1
            cycle = result['cycles'][0]
            assert cycle['card'] is None and cycle['last_four'] == '2478'
            assert cycle['charges_cents'] == 3000 and cycle['credits_cents'] == 500
            assert len(cycle['rows']) == 3
        finally:
            _remove_session(sid)


def test_unidentified_cycle_suffixless_rows_form_their_own_unlabeled_group():
    # Rows with a suffix label their own group; rows without one form a
    # separate group that stays unlabeled instead of vetoing the label of
    # the group they do not belong to.
    def bare(amount, merchant, **extra):
        r = row(amount, merchant, **extra)
        if 'ארבע ספרות אחרונות' not in extra:
            del r['ארבע ספרות אחרונות']
        return r
    rows = [bare(-10, 'Suffixed one', **{'ארבע ספרות אחרונות': '9688'}),
            bare(-20, 'Suffixed two', **{'ארבע ספרות אחרונות': '9688'}),
            bare(-30, 'No suffix one'),
            bare(-40, 'No suffix two')]
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            result = c.get('/api/card-statements', params={'sessionId': sid}).json()
            assert len(result['cycles']) == 2
            labeled = [cycle for cycle in result['cycles'] if cycle['last_four'] == '9688']
            unlabeled = [cycle for cycle in result['cycles'] if cycle['last_four'] is None]
            assert len(labeled) == 1 and len(unlabeled) == 1
            assert labeled[0]['charges_cents'] == 3000 and len(labeled[0]['rows']) == 2
            assert unlabeled[0]['charges_cents'] == 7000 and len(unlabeled[0]['rows']) == 2
        finally:
            _remove_session(sid)


def test_suspected_bank_repeats_warn_without_removing_amounts():
    rows = [row(amount, name, _provider='discount', _is_bank_row=True, תאריך_חיוב=date)
            for amount, name in [(2200, 'העברת שכר'), (-920, 'Rent')]
            for date in [None, '2026-06-20']]
    with TestClient(app) as c:
        sid = c.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            result = c.get('/api/charts/v2/month-overview', params={'sessionId': sid, 'month': '06/2026'}).json()
            assert result['breakdown'] == {'debits_cents': 184000, 'refunds_cents': 0,
                                           'possible_salary_repeats': 1, 'possible_debit_repeats': 1}
            assert result['total_income'] == 4400 and result['total_expenses'] == 1840
            assert [cat['name'] for cat in result['categories'] if cat['income']] == ['משכורת']
            income = c.get('/api/income-analysis', params={'sessionId': sid}).json()
            assert income['total'] == 4400 and income['possible_salary_repeats'] == 1
            for basis in ('billing', 'transaction'):
                params = dict(sessionId=sid, include_income=True, date_type=basis)
                assert c.get('/api/charts/v2/monthly', params=params).json()['months'] == [
                    dict(month='06/2026', amount=1840, income=4400,
                         possible_salary_repeats=1, possible_debit_repeats=1)
                ]
        finally:
            _remove_session(sid)


def test_ledger_views_filter_before_pagination_and_match_export(monkeypatch):
    from io import BytesIO
    from app.api import routes
    captured = []
    def workbook(frame, **kwargs):
        captured.append(list(frame['תיאור']))
        return BytesIO(b'test')
    monkeypatch.setattr(routes, 'export_to_excel', workbook)
    rows = [row(-310, 'Purchase'), row(10, 'Return'),
            row(-300, 'ישראכרט חיוב', _is_bank_row=True, _provider='discount'),
            row(900, 'הפקדת שכר', _is_bank_row=True, _provider='discount')]
    with TestClient(app) as client:
        sid = client.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            original = sessions[sid].copy(deep=True)
            for kind, names, expected in [
                ('all', ['Purchase', 'Return', 'ישראכרט חיוב'], 300),
                ('spending', ['Purchase', 'Return'], 300),
                ('refunds', ['Return'], -10),
                ('settlements', ['ישראכרט חיוב'], 0),
            ]:
                params = dict(sessionId=sid, month='07/2026', date_type='billing', ledger_kind=kind, hide_salary=True)
                data = client.get('/api/transactions', params={**params, 'page_size': 1}).json()
                assert data['total'] == len(names) and len(data['transactions']) == 1
                assert data['total_expenses'] == expected
                assert client.get('/api/export', params=params).status_code == 200
                assert sorted(captured[-1]) == sorted(names)
            assert client.get('/api/transactions', params=dict(sessionId=sid, ledger_kind='unsupported')).status_code == 422
            pd.testing.assert_frame_equal(original, sessions[sid])
        finally:
            _remove_session(sid)


def test_ledger_filters_totals_and_sorting_are_global_and_match_the_workbook():
    from io import BytesIO
    from openpyxl import load_workbook
    rows = [row(-n, f'Shop {n}') for n in range(1, 64)]
    rows += [row(4.91, 'Return', תאריך='2026-06-02'),
             row(-600, 'ישראכרט חיוב', _is_bank_row=True, _provider='discount', תאריך='2026-07-03'),
             row(-50.23, 'כאל חיוב', _is_bank_row=True, _provider='discount', תאריך='2026-07-03')]
    with TestClient(app) as client:
        sid = client.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            params = dict(sessionId=sid, month='07/2026', date_type='billing')
            def read(kind, **options):
                query = dict(params, ledger_kind=kind, page_size=1, **options)
                return client.get('/api/transactions', params=query).json()
            assert read('refunds')['transactions'][0]['סכום'] == 4.91
            assert read('activity')['total'] == 64
            assert read('activity')['transactions'][0]['תיאור'] == 'Shop 1'
            debit = read('settlements')
            assert debit['total'] == 2 and debit['total_expenses'] == 50.23
            assert debit['settlements']['bank_only_cents'] == 5023
            assert debit['settlements']['unresolved_cents'] == 60000
            sort = dict(sort_by='סכום', sort_order='asc')
            assert read('spending', **sort)['transactions'][0]['סכום'] == -63
            assert read('spending', page=51, **sort)['transactions'][0]['סכום'] == -14
            export = client.get('/api/export', params=dict(params, ledger_kind='spending', **sort))
            workbook = load_workbook(BytesIO(export.content))
            amounts = [r[-1] for r in list(workbook['עסקאות'].values)[1:]]
            assert amounts == sorted([-n for n in range(1, 64)] + [-50.23, 4.91])
            for path in ['/api/transactions', '/api/export']:
                assert client.get(path, params=dict(params, sort_by='invalid')).status_code == 422
        finally:
            _remove_session(sid)


def test_shifted_salary_with_missing_billing_date_keeps_both_month_views_in_agreement():
    rows = [row(2100.05, 'העברת שכר', _is_bank_row=True, _provider='discount', _income_shifted=True,
                תאריך='2026-12-31', תאריך_חיוב=None, חודש='01/2027'),
            row(-42, 'Rent', _is_bank_row=True, _provider='discount', תאריך='2026-12-31', תאריך_חיוב=None)]
    with TestClient(app) as client:
        sid = client.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            params = dict(sessionId=sid, month='01/2027')
            income = client.get('/api/income-analysis', params=params).json()
            assert income['total'] == 2100.05 and income['transactions'][0]['date'].startswith('2026-12-31')
            for basis in ['billing', 'transaction']:
                p = dict(params, date_type=basis)
                assert client.get('/api/charts/v2/month-overview', params=p).json()['total_income'] == 2100.05
                assert client.get('/api/transactions', params=p).json()['total_income'] == 2100.05
                dec = client.get('/api/charts/v2/month-overview', params=dict(p, month='12/2026')).json()
                assert dec['total_income'] == 0 and dec['imported_bank_outflow']['posted_debits_cents'] == 4200
        finally:
            _remove_session(sid)


def test_partial_cycle_stays_in_comparison_with_recorded_totals_and_flag():
    rows = [row(-n, f'Shop {n}', תאריך_חיוב=f'2026-0{n}-03') for n in (6, 7, 8)]
    rows += [row(-8, 'ישראכרט חיוב', _is_bank_row=True, _provider='discount', תאריך='2026-07-03')]
    with TestClient(app) as client:
        sid = client.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            params = dict(sessionId=sid, date_type='billing')
            result = client.get('/api/charts/v2/category-monthly-comparison', params=params).json()
            # The partial month is flagged, not erased: its recorded total is
            # compared like any other month (the UI marks it with a caveat).
            assert result['partial_months'] == ['07/2026']
            assert result['month_totals'] == {'06/2026': 6, '07/2026': 7, '08/2026': 8}
            assert result['grand_total'] == 21
            assert result['categories'][0]['months']['07/2026']['amount'] == 7
            assert result['categories'][0]['months']['08/2026']['delta_abs'] == 1
            series = client.get('/api/charts/v2/industry-monthly', params=params).json()
            assert series['months'] == ['06/2026', '08/2026']
        finally:
            _remove_session(sid)


def test_income_analysis_tracks_dashboard_month_and_repeat_flags_on_selected_basis():
    # One explicit December value date and one missing date. Both retain the
    # January income attribution and the original December posting date.
    rows = [row(2100.05, 'העברת שכר', _is_bank_row=True, _provider='discount',
                _income_shifted=True, תאריך='2026-12-31', תאריך_חיוב=bill, חודש='01/2027')
            for bill in ('2026-12-31', None)]
    with TestClient(app) as client:
        sid = client.post('/api/restore-session', json={'transactions': rows}).json()['session_id']
        try:
            params = dict(sessionId=sid)
            path = '/api/income-analysis'
            default = client.get(path, params=params).json()
            assert client.get(path, params=dict(params, date_type='invalid')).status_code == 422
            for basis, expected in [('transaction', {'01/2027': 4200.10}),
                                    ('billing', {'12/2026': 2100.05, '01/2027': 2100.05})]:
                query = dict(params, date_type=basis)
                income = client.get(path, params=query).json()
                if basis == 'transaction':
                    assert income == default
                assert {m['name']: m['value'] for m in income['months']} == expected
                assert income.get('possible_salary_repeats', 0) == (1 if basis == 'transaction' else 0)
                assert income['total'] == 4200.10
                series = client.get('/api/charts/v2/monthly', params=dict(query, include_income=True)).json()['months']
                assert {m['month']: m['income'] for m in series} == expected
                for point in series:
                    month = point['month']
                    filtered = dict(query, month=month)
                    detail = client.get(path, params=filtered).json()
                    overview = client.get('/api/charts/v2/month-overview', params=filtered).json()
                    assert detail['total'] == overview['total_income'] == point['income']
                    assert all(r['month'] == month and r['date'].startswith('2026-12-31')
                               for r in detail['transactions'])
                    key = 'possible_salary_repeats'
                    assert detail.get(key, 0) == overview['breakdown'][key] == point.get(key, 0)
            assert client.get(path, params=dict(params, month='12/2026')).json()['count'] == 0
            posted = client.get(path, params=dict(params, month='12/2026', date_type='posted')).json()
            assert posted['total'] == 4200.10 and posted['possible_salary_repeats'] == 1
            assert all(t['month'] == '12/2026' for t in posted['transactions'])
            assert client.get(path, params=params).json() == default
        finally:
            _remove_session(sid)
