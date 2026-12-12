"""Source identity for distinguishing otherwise equal imported rows."""
from collections.abc import Mapping
from typing import Any

import pandas as pd


_FIELDS = ('_provider', '_source_file', '_owner', '_is_bank_row',
           '_card_source_id', 'ארבע ספרות אחרונות', '_source_transaction_id')


def source_identity(row: Mapping[str, Any]) -> tuple[str, ...]:
    return tuple('' if pd.isna(value := row.get(key)) else str(value).strip() for key in _FIELDS)


def source_cycle(row: Mapping[str, Any]) -> str:
    billed = row.get('תאריך_חיוב')
    return '' if pd.isna(billed) else pd.Timestamp(billed).date().isoformat()


def restore_deduplication_key(row: Mapping[str, Any]):
    return (row['תאריך'], row['סכום'], row['תיאור'], source_identity(row), source_cycle(row))
