from typing import List, Optional
from pydantic import BaseModel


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
