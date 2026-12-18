"""Deposits are money IN, and car washes are not groceries.

Two sign/keyword collisions from the live data (2026-12):

- 'הפקדת מזומן בסניף' (+₪1,000, a branch cash DEPOSIT) was categorized
  'משיכת מזומן' because the bare keyword 'מזומן' matched and the catalog
  had no deposit entry. Deposit forms now map to 'העברת כספים', and the
  check-withdrawal override skips deposit phrasing entirely (a deposited
  cheque is not a rent cheque).
- 'סופר וואש שטיפה אמרי' (₪180, a car wash) was categorized 'אוכל'
  because the bare 'סופר' (supermarket) keyword matched the brand name.
  'סופר וואש' / 'שטיפה' now route it to הוצאות משתנות / טיפולים רכב.
"""
import sys
from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.main import app  # noqa: E402
from app.services.data_processor import process_data  # noqa: E402

client = TestClient(app)


def _bank_statement(rows):
    df = pd.DataFrame(rows)
    return process_data(df, 'תאריך', '₪ זכות/חובה', 'תיאור התנועה', None, None)


def test_branch_cash_deposit_is_a_transfer_in_not_a_withdrawal():
    processed = _bank_statement([
        {'תאריך': '2026-12-11', '₪ זכות/חובה': 1000, 'תיאור התנועה': 'הפקדת מזומן בסניף'},
        {'תאריך': '2026-12-10', '₪ זכות/חובה': -500, 'תיאור התנועה': 'משיכת מזומן כספומט'},
    ])
    by_desc = {r['תיאור']: r for _, r in processed.iterrows()}
    assert by_desc['הפקדת מזומן בסניף']['קטגוריה'] == 'העברת כספים'
    # A real ATM withdrawal keeps its category.
    assert by_desc['משיכת מזומן כספומט']['קטגוריה'] == 'משיכת מזומן'


def test_deposited_cheque_is_not_a_rent_cheque_withdrawal():
    processed = _bank_statement([
        {'תאריך': '2026-12-11', '₪ זכות/חובה': 2500, 'תיאור התנועה': 'הפקדת שיקים'},
        {'תאריך': '2026-12-03', '₪ זכות/חובה': -7200, 'תיאור התנועה': 'משיכת שיק'},
    ])
    by_desc = {r['תיאור']: r for _, r in processed.iterrows()}
    deposit = by_desc['הפקדת שיקים']
    assert deposit['קטגוריה'] == 'העברת כספים'
    assert (deposit.get('קטגוריה_משנה') or '') != 'שכר דירה'
    # A real cheque withdrawal is still rent.
    rent = by_desc['משיכת שיק']
    assert rent['קטגוריה'] == 'הוצאות שוטפות'
    assert rent['קטגוריה_משנה'] == 'שכר דירה'


def _restore(rows):
    resp = client.post("/api/restore-session", json={"transactions": rows})
    assert resp.status_code == 200, resp.text
    sid = resp.json()["session_id"]
    txns = client.get(
        "/api/transactions", params={"sessionId": sid, "page_size": 100}
    ).json()["transactions"]
    return {t["id"]: t for t in txns}


def test_car_wash_stored_as_food_is_repaired_on_restore():
    cats = _restore([
        {"id": 1, "תאריך": "2026-12-02", "תיאור": "סופר וואש שטיפה אמרי",
         "קטגוריה": "אוכל", "סכום": -180.0},
        # A supermarket whose name starts with סופר stays groceries.
        {"id": 2, "תאריך": "2026-12-02", "תיאור": "סופר יהודה",
         "קטגוריה": "שונות", "סכום": -90.0},
    ])
    assert cats[1]["קטגוריה"] == "הוצאות משתנות"
    assert cats[1]["קטגוריה_משנה"] == "טיפולים רכב"
    assert cats[2]["קטגוריה"] == "אוכל"


@pytest.mark.parametrize('desc', ['הפקדת מזומן בסניף', 'הפקדת שיקים'])
def test_deposit_descriptors_map_to_transfers_in_catalog(desc):
    cats = _restore([
        {"id": 1, "תאריך": "2026-12-11", "תיאור": desc,
         "קטגוריה": "שונות", "סכום": 1000.0},
    ])
    assert cats[1]["קטגוריה"] == "העברת כספים"
