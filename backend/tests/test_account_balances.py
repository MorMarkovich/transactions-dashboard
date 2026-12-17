"""Bank-reported account balances (יתרת עו"ש) in session-info / session-files.

bank-sync stamps bank rows with _account_balance + _balance_as_of at scrape
time (bank-sync/src/balance.js). The backend exposes the newest observation
per source file; card sources and pre-feature snapshots expose nothing.
"""
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.api import routes

T1 = '2026-11-17T19:00:00.000Z'
T2 = '2026-12-17T19:00:00.000Z'
BANK = 'בנק דיסקונט (מור)'
CARD = 'ישראכרט (מור)'


def _row(date, amount, desc, source, bank, balance=None, as_of=None):
    d = pd.Timestamp(date)
    row = {
        'תאריך': d, 'סכום': float(amount), 'תיאור': desc, 'קטגוריה': 'שונות',
        'קטגוריה_משנה': '', 'סכום_מוחלט': abs(float(amount)),
        'חודש': d.strftime('%m/%Y'), 'יום_בשבוע': d.dayofweek,
        'תאריך_חיוב': pd.NaT, 'חודש_חיוב': None, 'הערות': None,
        '_provider': 'discount' if bank else 'isracard', '_owner': 'מור',
        '_is_bank_row': bank, '_source_file': source, 'id': None,
    }
    if balance is not None:
        row['_account_balance'] = balance
        row['_balance_as_of'] = as_of
    return row


@pytest.fixture()
def client():
    df = pd.DataFrame([
        # bank rows: two observations — the older stamp survives on its row,
        # the newest one is the current balance
        _row('2026-11-10', -100, 'חיוב ישן', BANK, True, balance=1000.0, as_of=T1),
        _row('2026-12-01', 5000, 'משכורת', BANK, True, balance=900.5, as_of=T2),
        _row('2026-12-05', -50, 'חיוב', BANK, True),  # unstamped bank row
        # card row — even a stamped card row is not a bank balance
        _row('2026-12-02', -200, 'קנייה', CARD, False, balance=42.0, as_of=T2),
    ])
    routes.sessions['t-balances'] = df
    with TestClient(app) as c:
        yield c
    routes.sessions.pop('t-balances', None)


def test_session_info_exposes_newest_bank_balance(client):
    info = client.get('/api/session-info', params={'sessionId': 't-balances'}).json()
    assert info['account_balances'] == [
        {'source_file': BANK, 'balance': 900.5, 'as_of': T2},
    ]


def test_session_files_carry_balance_only_for_the_bank_file(client):
    files = client.get('/api/session-files', params={'sessionId': 't-balances'}).json()['files']
    by_name = {f['name']: f for f in files}
    assert by_name[BANK]['balance'] == 900.5
    assert by_name[BANK]['balance_as_of'] == T2
    assert by_name[CARD]['balance'] is None
    assert by_name[CARD]['balance_as_of'] is None


def test_snapshot_without_balance_columns_stays_silent(client):
    df = pd.DataFrame([
        _row('2026-12-01', -100, 'חיוב', BANK, True),
        _row('2026-12-02', -200, 'קנייה', CARD, False),
    ])
    routes.sessions['t-balances'] = df
    info = client.get('/api/session-info', params={'sessionId': 't-balances'}).json()
    assert info['account_balances'] == []
    files = client.get('/api/session-files', params={'sessionId': 't-balances'}).json()['files']
    assert all(f['balance'] is None and f['balance_as_of'] is None for f in files)
