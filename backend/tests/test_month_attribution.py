"""Regression tests for shift-aware month attribution.

bank-sync moves an end-of-month salary into the month it belongs to and records
that in the חודש / חודש_חיוב columns. Every month view must honor those columns
instead of re-deriving the month from the raw date — otherwise income lands in
the wrong month and per-month savings rates stop making sense.
"""
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.main import app

from app.api.routes import (
    sessions, get_month_overview, get_monthly_v2, _month_series, _month_key, _remove_session,
)


def _setup(key, rows):
    df = pd.DataFrame(rows)
    df['תאריך'] = pd.to_datetime(df['תאריך'])
    if 'תאריך_חיוב' in df.columns:
        df['תאריך_חיוב'] = pd.to_datetime(df['תאריך_חיוב'])
    df['סכום_מוחלט'] = df['סכום'].abs()
    sessions[key] = df
    return key


# Salary dated 2026-04-30 but attributed (חודש) to 05/2026 by the income shift.
SHIFTED = [
    {'תאריך': '2026-04-30', 'סכום': 13000, 'תיאור': 'ישראכרט מש משכורת', 'קטגוריה': 'שונות',
     'חודש': '05/2026', 'חודש_חיוב': '05/2026', 'תאריך_חיוב': '2026-05-01'},
    {'תאריך': '2026-05-10', 'סכום': -500, 'תיאור': 'שופרסל', 'קטגוריה': 'מזון וצריכה',
     'חודש': '05/2026', 'חודש_חיוב': '05/2026', 'תאריך_חיוב': '2026-05-10'},
]


@pytest.mark.asyncio
async def test_shifted_salary_counts_in_attributed_month():
    sid = _setup('t-shift-1', SHIFTED)
    may = await get_month_overview(sid, '05/2026', 'transaction')
    assert may['total_income'] == 13000  # salary belongs to May (its attributed month)


@pytest.mark.asyncio
async def test_shifted_salary_absent_from_raw_date_month():
    sid = _setup('t-shift-2', SHIFTED)
    apr = await get_month_overview(sid, '04/2026', 'transaction')
    # The 2026-04-30 date must NOT pull the salary into April — that was the bug.
    assert apr['total_income'] == 0


@pytest.mark.asyncio
async def test_month_overview_and_buttons_agree():
    sid = _setup('t-shift-3', SHIFTED)
    months = [m['month'] for m in (await get_monthly_v2(sid, 'transaction'))['months']]
    # The expense is in May, so the month button is May — the same month the
    # overview attributes the income to.
    assert '05/2026' in months
    may = await get_month_overview(sid, '05/2026', 'transaction')
    assert may['total_income'] == 13000 and may['total_expenses'] == 500


@pytest.mark.asyncio
async def test_monthly_activity_includes_income_only_months_without_changing_spending_views():
    sid = _setup('t-activity', [*SHIFTED, {
        'תאריך': '2026-05-31', 'סכום': 2000, 'תיאור': 'הכנסה נוספת', 'קטגוריה': 'שונות',
        'חודש': '06/2026', 'חודש_חיוב': '06/2026',
    }])
    assert (await get_monthly_v2(sid, 'billing'))['months'] == [{'month': '05/2026', 'amount': 500}]
    assert (await get_monthly_v2(sid, 'billing', include_income=True))['months'] == [
        {'month': '05/2026', 'amount': 500, 'income': 13000},
        {'month': '06/2026', 'amount': 0, 'income': 2000},
    ]


def test_month_series_falls_back_when_column_missing():
    df = pd.DataFrame({'תאריך': pd.to_datetime(['2026-04-30'])})
    assert list(_month_series(df, 'transaction')) == ['04/2026']


def test_month_key_sorts_chronologically():
    assert sorted(['12/2025', '01/2026', '03/2025'], key=_month_key) == ['03/2025', '12/2025', '01/2026']


def test_restored_refunds_offset_the_original_category_in_the_credit_month():
    category = 'ציוד לדוגמה'
    charge = {
        'תאריך': '2026-05-12', 'תאריך_חיוב': '2026-05-19',
        'תיאור': 'ארזית לדוגמה', 'סכום': -100,
        'קטגוריה': category, 'קטגוריה_משנה': 'ציוד',
    }
    card_refund = {
        'תאריך': '2026-06-01', 'תאריך_חיוב': '2026-07-02',
        'תיאור': 'ארזית לדוגמה', 'סכום': 30, 'קטגוריה': 'שונות',
    }
    bank_refund = {
        'תאריך': '2026-06-03', 'תיאור': 'זיכוי ארזית לדוגמה', 'סכום': 20,
        'קטגוריה': 'שונות', '_is_bank_row': True,
    }
    salary = {
        'תאריך': '2026-06-01', 'תאריך_חיוב': '2026-06-01',
        'תיאור': 'ישראכרט מש משכורת', 'סכום': 1000, 'קטגוריה': 'שונות',
    }
    bank_transfer = {
        'תאריך': '2026-06-03', 'תיאור': 'זיכוי העברה נכנסת', 'סכום': 200,
        'קטגוריה': 'שונות', '_is_bank_row': True,
    }
    with TestClient(app) as client:
        restored = client.post('/api/restore-session', json={
            'transactions': [charge, card_refund, bank_refund, salary, bank_transfer],
            'custom_categories': [category],
        })
        assert restored.status_code == 200
        session_id = restored.json()['session_id']
        params = {'sessionId': session_id}
        try:
            metrics = client.get('/api/metrics', params=params).json()
            assert metrics['total_expenses'] == 50
            assert metrics['total_income'] == 1200
            assert client.get('/api/charts/v2/income-sources', params=params).json()['total'] == 1200

            june = client.get('/api/charts/v2/month-overview', params={**params, 'month': '06/2026'}).json()
            july = client.get('/api/charts/v2/month-overview', params={
                **params, 'month': '07/2026', 'date_type': 'billing',
            }).json()
            assert june['total_expenses'] == -50
            assert july['total_expenses'] == -30
            june_categories = {row['name']: row for row in june['categories']}
            assert june_categories[category] == {'name': category, 'expenses': -50, 'income': 0}

            assert june['cumulative_expenses'][:4] == [-30, -30, -50, -50]
            income = client.get('/api/income-analysis', params=params).json()
            assert income['total'] == 1200
            assert income['count'] == 2

            detail = client.get('/api/charts/v2/category-transactions', params={
                **params, 'category': category, 'month': '06/2026',
            }).json()
            assert detail['total'] == -50
            assert len(detail['transactions']) == 2
            assert all(row['_is_refund'] and row['קטגוריה_משנה'] == 'ציוד' for row in detail['transactions'])
            assert all(row['_refund_charge'] == {'date': '2026-05-12', 'amount': 100} for row in detail['transactions'])
        finally:
            _remove_session(session_id)


def test_restored_unlabeled_reversal_leaves_only_corrected_charge():
    merchant = 'בית עסק לדוגמה'
    purchase = {
        'תאריך': '2026-08-10', 'תאריך_חיוב': '2026-08-20', 'תיאור': merchant,
        'סכום': -1200, '_owner': 'חשבון אישי', '_is_bank_row': False,
        'קטגוריה': 'קניות', 'קטגוריה_משנה': 'אביזרים',
    }
    # Some saved credits only name the merchant and lack credit-card metadata.
    reversal = {
        'תאריך': '2026-08-10', 'תאריך_חיוב': '2026-08-15', 'תיאור': merchant,
        'סכום': 1200, '_owner': 'חשבון אישי', '_is_bank_row': True, 'קטגוריה': 'שונות',
    }
    correction = {**purchase, 'תאריך': '2026-08-11', 'סכום': -120}
    with TestClient(app) as client:
        restored = client.post('/api/restore-session', json={'transactions': [reversal, correction, purchase]})
        assert restored.status_code == 200
        session_id = restored.json()['session_id']
        try:
            ledger = client.get('/api/transactions', params={'sessionId': session_id}).json()
            assert ledger['total_expenses'] == 120
            assert ledger['total_income'] == 0
            refund = next(row for row in ledger['transactions'] if row['_is_refund'])
            assert refund['_refund_charge'] == {'date': '2026-08-10', 'amount': 1200}
            assert refund['קטגוריה'] == 'קניות'
            assert refund['קטגוריה_משנה'] == 'אביזרים'
        finally:
            _remove_session(session_id)
