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
