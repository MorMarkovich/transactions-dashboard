import pandas as pd
import pytest

from app.services.data_processor import match_refunds
from app.services.transaction_amounts import detect_refunds


def _classify(rows):
    frame = pd.DataFrame(rows)
    frame['תאריך'] = pd.to_datetime(frame['תאריך'])
    frame['_is_refund'] = detect_refunds(frame)
    match_refunds(frame)
    return frame


@pytest.mark.parametrize('description', ['משכורת ממעסיק', 'זיכוי העברה נכנסת', 'העברה בביט', 'הפקדת מזומן'])
@pytest.mark.parametrize('bank_row', [True, False])
def test_explicit_income_and_transfer_descriptions_cannot_match_a_debit(description, bank_row):
    base = {'תאריך': '2026-08-12', 'תיאור': description, '_is_bank_row': bank_row}
    result = _classify([{**base, 'סכום': -80}, {**base, 'סכום': 80}])
    assert not result['_is_refund'].any()
    assert result['_refund_charge'].isna().all()


def test_exact_match_reserves_the_charge_before_partial_refunds():
    entries = [
        {'תאריך': '2026-08-10', 'תיאור': 'ספק לדוגמה', 'סכום': -120},
        {'תאריך': '2026-08-11', 'תיאור': 'זיכוי ספק לדוגמה', 'סכום': 20},
        {'תאריך': '2026-08-12', 'תיאור': 'זיכוי ספק לדוגמה', 'סכום': 120},
    ]
    result = _classify(entries)
    assert result['_is_refund'].tolist() == [False, True, True]
    assert result['_refund_charge'].tolist() == [None, None, {'date': '2026-08-10', 'amount': 120}]


def test_unknown_positive_requires_a_unique_charge_on_the_same_account():
    charge = {'תאריך': '2026-08-10', 'תיאור': 'ספק לדוגמה', 'סכום': -70, 'ארבע ספרות אחרונות': '1234'}
    credit = {**charge, 'תאריך': '2026-08-11', 'סכום': 70, '_is_bank_row': True}
    different_card = {**credit, 'ארבע ספרות אחרונות': '9876'}
    ambiguous_charge = {**charge, 'תיאור': 'ספק לדוגמה (תשלום 1/2)'}
    result = _classify([charge, ambiguous_charge, credit, different_card])
    assert not result['_is_refund'].any()
    assert result['_refund_charge'].isna().all()
