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
            assert july[-1]['card'] is None and july[-1]['last_four'] is None
            assert july[-1]['charges_cents'] == 1000
            assert 'stable-a' not in str(result)
            pd.testing.assert_frame_equal(before, sessions[sid])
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
        finally:
            _remove_session(sid)
