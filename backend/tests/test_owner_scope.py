from fastapi.testclient import TestClient
from app.main import app
from app.api.routes import _remove_session


def test_owner_option_matches_trimmed_import_rows_across_date_modes():
    items = [
        {'תאריך':'2026-04-29','תאריך_חיוב':'2026-05-04','תיאור':'Example A','סכום':-30,'קטגוריה':'שונות','_owner':'Owner A '},
        {'תאריך':'2026-05-01','תאריך_חיוב':'2026-05-04','תיאור':'Example B','סכום':-40,'קטגוריה':'שונות','_owner':'Owner B'},
    ]
    with TestClient(app) as c:
        sid=c.post('/api/restore-session',json={'transactions':items}).json()['session_id']
        scoped=None
        try:
            assert 'Owner A' in c.get('/api/owners',params={'sessionId':sid}).json()
            scoped=c.post('/api/session/scope',json={'session_id':sid,'owner':'Owner A'}).json()['session_id']
            for month,basis in [('05/2026','billing'),('04/2026','transaction')]:
                p={'sessionId':scoped,'month':month,'date_type':basis}
                assert c.get('/api/transactions',params=p).json()['total']==1
                assert c.get('/api/charts/v2/month-overview',params=p).json()['total_expenses']==30
        finally:
            if scoped: _remove_session(scoped)
            _remove_session(sid)


def test_owner_tabs_keep_independent_views_and_release_them_with_base(monkeypatch):
    from app.api import routes
    monkeypatch.setattr(routes, 'MAX_SESSIONS_PER_USER', 3)
    rows = [
        {'תאריך': '2026-05-03', 'תיאור': 'Example ' + owner, 'סכום': -amount,
         'קטגוריה': 'שונות', '_owner': owner}
        for owner, amount in [('A', 30), ('B', 40)]
    ]
    with TestClient(app) as client:
        base = client.post('/api/restore-session', json={'transactions': rows}).json()['session_id']

        def scope(owner):
            response = client.post('/api/session/scope', json={'session_id': base, 'owner': owner})
            assert response.status_code == 200
            return response.json()['session_id']

        try:
            first, second = scope('A'), scope('B')
            assert first != second
            for sid, expected in [(first, 30), (second, 40), (base, 70)]:
                response = client.get('/api/transactions', params={'sessionId': sid})
                assert response.status_code == 200
                assert response.json()['total_expenses'] == expected
            assert scope('A') == first
            third = scope('C')
            assert second not in routes.sessions
            assert {first, third, base} <= routes.sessions.keys()
        finally:
            _remove_session(base)
        assert not any(key.startswith(base + '::') for key in routes.sessions)
