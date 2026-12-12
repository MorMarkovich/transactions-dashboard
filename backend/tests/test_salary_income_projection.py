import io

import pandas as pd
import pytest
from httpx import ASGITransport, AsyncClient
from openpyxl import load_workbook

from app.api.routes import sessions, _remove_session
from app.main import app
from app.services.transaction_amounts import salary_income_mask


@pytest.mark.asyncio
@pytest.mark.parametrize('origin', ['old snapshot', 'new CSV'])
async def test_salary_is_income_and_not_in_the_transaction_screen_or_its_export(origin):
    rows = [
        ('2026-12-01', 'הפקדת שכר מעסיק א לדוגמה', 11111.10, 'שונות'),
        ('2026-12-02', 'זיכוי משכורת מעסיק ב לדוגמה', 22222.20, 'שונות'),
        ('2026-12-03', 'שכר דירה בדיקה', -3100, 'הוצאות שוטפות'),
        ('2026-12-04', 'זיכוי ספק בדיקה', 50, 'שונות'),
        ('2026-12-05', 'העברה נכנסת לדוגמה', 9000, 'העברת כספים'),
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        if origin == 'old snapshot':
            payload = [{'תאריך': d, 'תיאור': name, 'סכום': amount, 'קטגוריה': category}
                       for d, name, amount, category in rows]
            response = await client.post('/api/restore-session', json={'transactions': payload})
        else:
            csv = 'תאריך עסקה,שם בית עסק,₪ זכות/חובה,יום ערך\n'
            csv += ''.join(f'{d},{name},{amount},{d}\n' for d, name, amount, _ in rows)
            response = await client.post('/api/upload', files={'file': ('fixture.csv', csv.encode(), 'text/csv')})
        assert response.status_code == 200, response.text
        sid = response.json()['session_id']
        try:
            stored_before = sessions[sid].copy(deep=True)
            params = {'sessionId': sid, 'hide_salary': True}
            ledger = (await client.get('/api/transactions', params=params)).json()
            assert ledger['total'] == 3
            assert {row['תיאור'] for row in ledger['transactions']} == {r[1] for r in rows[2:]}
            assert ledger['total_expenses'] == 3050
            assert ledger['total_income'] == 9000
            export = await client.get('/api/export', params=params)
            assert export.status_code == 200
            workbook = load_workbook(io.BytesIO(export.content))
            headers, *exported = workbook['עסקאות'].values
            assert {v[headers.index('תיאור')] for v in exported} == {r[1] for r in rows[2:]}
            analysis = (await client.get('/api/income-analysis', params={'sessionId': sid, 'category': 'משכורת'})).json()
            assert analysis['count'] == 2
            assert analysis['total'] == 33333.30
            assert {r['source'] for r in analysis['transactions']} == {r[1] for r in rows[:2]}
            assert {r['category'] for r in analysis['transactions']} == {'משכורת'}
            assert len((await client.get('/api/transactions', params={'sessionId': sid})).json()['transactions']) == 5
            pd.testing.assert_frame_equal(sessions[sid], stored_before)
        finally:
            _remove_session(sid)


def test_salary_detection_requires_positive_specific_payroll_label():
    descriptions = ['שכ״ע לדוגמה', 'Payroll ACME', 'שכר דירה', 'שכר טרחה', 'העברה נכנסת', 'החזר משכורת', 'משכורת']
    frame = pd.DataFrame({'תיאור': descriptions, 'סכום': [500, 500, 500, 500, 500, 500, -500]})
    assert salary_income_mask(frame).tolist() == [True, True, False, False, False, False, False]
