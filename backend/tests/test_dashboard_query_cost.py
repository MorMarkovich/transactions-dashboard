"""Dashboard work budgets use row counts, not machine-dependent CI timings."""
import pandas as pd
import pytest

from app.api import routes
from app.core.constants import FINANCING_CATEGORY
from app.services import transaction_amounts


@pytest.fixture
def measured_rows(monkeypatch):
    """Count text searches and expensive Series allocations on the hot paths."""
    work = {'salary': 0, 'series': 0}
    match = transaction_amounts.salary_description_mask
    original = pd.DataFrame.iterrows

    def trace_salary(descriptions):
        work['salary'] += len(descriptions)
        return match(descriptions)

    def trace_rows(frame):
        for row in original(frame):
            work['series'] += 1
            yield row

    monkeypatch.setattr(transaction_amounts, 'salary_description_mask', trace_salary)
    monkeypatch.setattr(pd.DataFrame, 'iterrows', trace_rows)
    return work


@pytest.mark.asyncio
async def test_large_billing_cycle_ties_to_overview_without_per_purchase_series(monkeypatch, measured_rows):
    # Gaps in the index model a filtered ledger. Keep the finance row on the
    # statement but exclude it from spending, and never charge the bank twice.
    purchases = 1200
    day = pd.Timestamp('2026-02-05')
    rows = [('Purchase', -1.17)] * purchases + [('Refund', 0.09), ('Loan', -53), ('ישראכרט חיוב', -1456.91)]
    df = pd.DataFrame([
        {'תאריך': day, 'תאריך_חיוב': day, 'סכום': amount, 'תיאור': desc,
         'קטגוריה': FINANCING_CATEGORY if desc == 'Loan' else 'Daily',
         '_is_bank_row': desc == 'ישראכרט חיוב', '_is_refund': desc == 'Refund',
         '_provider': 'bank' if desc == 'ישראכרט חיוב' else 'isracard',
         '_settlement_status': 'unresolved' if desc == 'ישראכרט חיוב' else '',
         '_reconciliation_bank_source': desc == 'ישראכרט חיוב',
         '_owner': 'A', '_card_source_id': 'source-A'}
        for desc, amount in rows
    ], index=range(11, len(rows) * 2 + 11, 2))
    before = df.copy(deep=True)
    monkeypatch.setitem(routes.sessions, 'cycle', df)

    statement = await routes.get_card_statements('cycle')
    overview = await routes.get_month_overview('cycle', '02/2026', 'billing')

    cycle, = statement['cycles']
    assert len(cycle['rows']) == purchases + 2
    assert [item['merchant'] for item in cycle['rows'] if not item['included']] == ['Loan']
    assert cycle['charges_cents'] == 145700
    assert cycle['credits_cents'] == 9
    assert cycle['spending_cents'] == 140391
    assert overview['total_expenses'] == 1403.91
    assert overview['breakdown']['debits_cents'] == 140400
    assert overview['breakdown']['refunds_cents'] == 9
    comparison, = overview['settlement_comparisons']
    assert comparison['bank_cents'] == comparison['detail_cents'] == 145691
    assert comparison['included_cents'] == cycle['spending_cents']
    pd.testing.assert_frame_equal(df, before)
    assert measured_rows['series'] < 10
    assert measured_rows['salary'] < 10


@pytest.mark.asyncio
async def test_recent_activity_never_scans_other_months_for_salary(monkeypatch, measured_rows):
    # The page only needs the June purchases. Several credits appear in May.
    rows = [('05/2026', 'Payroll', 500)] * 500 + [
        ('06/2026', 'Refund', 1.01), ('06/2026', 'Grocery', -15.34),
        ('06/2026', 'Payroll', 2400), ('06/2026', 'Transfer', 5.25),
    ]
    df = pd.DataFrame([
        {'חודש_חיוב': month, 'תאריך': pd.Timestamp('2026-05-28'), 'תיאור': desc,
         'סכום': amount, 'סכום_מוחלט': abs(amount), 'קטגוריה': 'Daily', '_is_refund': desc == 'Refund'}
        for month, desc, amount in rows
    ])
    monkeypatch.setitem(routes.sessions, 'activity', df)
    activity = await routes.get_transactions(
        'activity', month='06/2026', date_type='billing', hide_salary=True, ledger_kind='activity', page_size=1,
    )
    assert activity['total'] == 3
    assert [t['תיאור'] for t in activity['transactions']] == ['Refund']
    assert (activity['expense_count'], activity['income_count']) == (2, 1)
    assert (activity['total_expenses'], activity['total_income']) == (14.33, 5.25)
    assert measured_rows['salary'] < 15


@pytest.mark.asyncio
async def test_anomalies_keep_stable_top_fifteen_and_skip_ordinary_rows(monkeypatch, measured_rows):
    # Equal deviations in two categories. Individual transaction IDs must
    # survive the global cutoff without new ordering or a category-local cap.
    rows = [(cat, -9.75) for cat in ['B', 'A'] for _ in range(400)]
    rows += [(cat, -190) for cat in ['B', 'A'] for _ in range(10)]
    rows += [('A', 1200), ('B', 1111), (FINANCING_CATEGORY, -2200)]
    df = pd.DataFrame([{'קטגוריה': cat, 'סכום': amount, 'id': i, 'תיאור': f'Item {i}'}
                       for i, (cat, amount) in enumerate(rows)])
    monkeypatch.setitem(routes.sessions, 'outliers', df)
    items = (await routes.get_anomalies('outliers'))['anomalies']
    assert [item['transaction']['id'] for item in items] == [*range(810, 820), *range(800, 805)]
    assert all(item['amount'] == 190 and item['deviation'] > 2 for item in items)
    assert measured_rows['series'] <= 20


def test_payroll_matching_preserves_position_and_missing_amounts():
    ledger = pd.DataFrame({'תיאור': ['Payroll', 'Other', 'Payroll', 'Payroll', 'Payroll', 'Other'],
                           'סכום': [1, 2, -1, 0, 2, 3]}, index=[7, 7, 2, 3, 3, 12])
    before = ledger.copy(deep=True)
    actual = transaction_amounts.salary_income_mask(ledger)
    assert actual.index.equals(ledger.index)
    assert actual.tolist() == [True, False, False, False, True, False]
    pd.testing.assert_frame_equal(before, ledger)

    ledger['סכום'] = pd.array([1, 2, -1, 0, None, None], dtype='Float64')
    expected = pd.Series([True, False, False, False, pd.NA, False], index=ledger.index, dtype='boolean')
    pd.testing.assert_series_equal(transaction_amounts.salary_income_mask(ledger), expected, check_names=False)


@pytest.mark.asyncio
@pytest.mark.parametrize('basis', ['billing', 'transaction'])
async def test_legacy_month_labels_share_one_budget_period_and_preserve_the_posting_date(monkeypatch, basis):
    df = pd.DataFrame({
        'תיאור': ['First', 'Second', 'Payroll'],
        'סכום': [-18.15, -5.01, 610.51],
        'סכום_מוחלט': [18.15, 5.01, 610.51],
        'קטגוריה': ['Daily'] * 3,
        'תאריך': pd.to_datetime(['2025-09-10', '2025-09-18', '2025-08-31']),
        'חודש': ['9/2025', '09/2025', '9/2025'],
        'חודש_חיוב': ['09/2025', '9/2025', None],
        '_is_refund': [False] * 3,
        '_spending_partial_source': [False, basis == 'billing', False],
    })
    df.attrs['partial_spending_months'] = {'transaction': ['9/2025']}
    before = df.copy(deep=True)
    monkeypatch.setitem(routes.sessions, 'mixed-months', df)

    chart = await routes.get_monthly_v2('mixed-months', basis, True)
    assert chart['months'] == [{'month': '09/2025', 'amount': 23.16, 'income': 610.51, 'spending_partial': True}]
    for month in ('9/2025', '09/2025'):
        summary = await routes.get_month_overview('mixed-months', month, basis)
        activity = await routes.get_transactions('mixed-months', month=month, date_type=basis,
                                                  ledger_kind='activity', hide_salary=True)
        assert summary['month'] == '09/2025'
        assert summary['total_expenses'] == activity['total_expenses'] == 23.16
        assert summary['spending_partial'] and activity['spending_partial']
        assert summary['total_income'] == 610.51 and activity['total'] == 2
    posted = await routes.get_income_analysis('mixed-months', month='08/2025', date_type='posted')
    assert posted['total'] == 610.51
    pd.testing.assert_frame_equal(df, before)
    assert df.attrs == before.attrs


def test_month_labels_only_pad_valid_single_digit_months():
    untouched = ['0/2025', '2/0000', '3/25', '04/2025', '5/2025 ', ' 6/2025', '13/2025', 'a/2025']
    frame = pd.DataFrame({'חודש': [*untouched, '1/2025', '9/2025']})
    assert routes._month_series(frame, 'transaction').tolist() == [*untouched, '01/2025', '09/2025']


@pytest.mark.asyncio
async def test_catalog_appends_only_the_current_sessions_used_categories(monkeypatch):
    baseline = await routes.get_category_catalog(None)
    seeded = baseline['categories']
    first = pd.DataFrame({'קטגוריה': ['Zeta', 'Alpha', 'Zeta', ' ', None, pd.NA, 12, seeded[0]['name']]})
    second = pd.DataFrame({'קטגוריה': ['Others'], 'קטגוריה_משנה': ['Special']})
    monkeypatch.setitem(routes.sessions, 'first', first)
    monkeypatch.setitem(routes.sessions, 'second', second)
    first_catalog = await routes.get_category_catalog('first')
    assert first_catalog['categories'] == seeded + [{'name': 'Alpha', 'icon': ''}, {'name': 'Zeta', 'icon': ''}]
    assert first_catalog['subcategories'] == baseline['subcategories']
    second_catalog = await routes.get_category_catalog('second')
    assert second_catalog['categories'] == seeded + [{'name': 'Others', 'icon': ''}]
    assert second_catalog['subcategories']['Others'] == [{'name': 'Special', 'icon': ''}]
    assert await routes.get_category_catalog(None) == baseline
