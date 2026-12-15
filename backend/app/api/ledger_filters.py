"""Shared contract for live ledger queries and captured research scopes."""

from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class AccountFilters(BaseModel):
    model_config = ConfigDict(extra='forbid')
    start: date | None = None
    end: date | None = None
    account_id: str | None = Field(default=None, min_length=1, max_length=64)


class LedgerFilters(AccountFilters):
    symbol: str | None = Field(default=None, pattern=r'^[0-9]{5,6}(\.(SH|SZ|BJ|HK))?$')
    market: Literal['SH', 'SZ', 'BJ', 'HK'] | None = None
    status: Literal['closed', 'open', 'unknown'] | None = None
    outcome: Literal['win', 'loss', 'flat'] | None = None

    @field_validator('symbol', 'market', mode='before')
    @classmethod
    def normalize_code(cls, value):
        return value.strip().upper() if isinstance(value, str) else value
