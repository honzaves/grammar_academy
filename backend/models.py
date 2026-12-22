from datetime import datetime
from typing import Any, List, Optional
from pydantic import AwareDatetime, BaseModel, Field, field_validator

from config import LANG_NAMES

_SQLITE_MAX = 2**63 - 1     # larger integers can't be bound to a query


class ExerciseRequest(BaseModel):
    lang: str
    level: str
    topic_id: str
    topic_title: str
    topic_desc: str
    exercise_types: List[str] = ["multiple_choice", "fill_blank", "correction", "translation"]
    native_lang: str = "English"
    model: Optional[str] = None
    exclude_ids: List[int] = []


class TheoryRequest(BaseModel):
    lang: str
    level: str
    topic_id: str
    topic_title: str
    topic_desc: str
    native_lang: str = "English"
    model: Optional[str] = None
    force: bool = False


class ProgressUpdate(BaseModel):
    lang: str
    topic_id: str
    correct: bool
    streak: int


class XpUpdate(BaseModel):
    lang: str
    amount: int


class PregenRequest(BaseModel):
    lang: str
    level: str
    topic_id: str
    topic_title: str
    topic_desc: str
    exercise_types: List[str] = ["multiple_choice", "fill_blank", "correction", "translation"]
    native_lang: str = "English"
    count: int = 10
    model: Optional[str] = None


class SettingsPayload(BaseModel):
    data: dict


class OfflineResult(BaseModel):
    """One practice result recorded on the phone. Whatever passes here can be stored."""
    id: str = Field(min_length=1)
    lang: str
    topic_id: str = Field(min_length=1)
    exercise_id: Optional[int] = Field(None, ge=-_SQLITE_MAX - 1, le=_SQLITE_MAX)
    correct: bool
    streak: int = Field(ge=0, le=_SQLITE_MAX)
    xp: int = Field(ge=0, le=_SQLITE_MAX)
    at: AwareDatetime       # held as local time without an offset, as the tables store it

    @field_validator("id", "topic_id")
    @classmethod
    def _encodable(cls, value: str) -> str:
        value.encode()      # a lone surrogate raises UnicodeEncodeError, a ValueError
        return value

    @field_validator("lang")
    @classmethod
    def _known_language(cls, value: str) -> str:
        if value not in LANG_NAMES:
            raise ValueError("unknown language")
        return value

    @field_validator("at")
    @classmethod
    def _to_local(cls, value: datetime) -> datetime:
        try:
            return value.astimezone().replace(tzinfo=None)
        except (OverflowError, OSError) as exc:
            raise ValueError(f"cannot be converted to local time: {exc}") from exc


class OfflineSync(BaseModel):
    results: List[Any]      # checked one by one, so a bad one can't block the rest
