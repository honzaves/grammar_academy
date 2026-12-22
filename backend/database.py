import sqlite3
from contextlib import contextmanager
import config


@contextmanager
def get_db():
    conn = sqlite3.connect(config.DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db():
    with get_db() as conn:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS exercises (
                id             INTEGER PRIMARY KEY AUTOINCREMENT,
                lang           TEXT NOT NULL,
                level          TEXT NOT NULL,
                topic_id       TEXT NOT NULL,
                type           TEXT NOT NULL,
                question       TEXT NOT NULL,
                options        TEXT DEFAULT '[]',
                correct_answer TEXT NOT NULL,
                explanation    TEXT NOT NULL,
                native_lang    TEXT DEFAULT 'English',
                created_at     TEXT DEFAULT CURRENT_TIMESTAMP,
                used_count     INTEGER DEFAULT 0,
                last_used      TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_ex_topic ON exercises(lang, topic_id);

            CREATE UNIQUE INDEX IF NOT EXISTS idx_ex_unique_question
                ON exercises(lang, topic_id, question);

            CREATE TABLE IF NOT EXISTS theory (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                lang        TEXT NOT NULL,
                topic_id    TEXT NOT NULL,
                native_lang TEXT NOT NULL DEFAULT 'English',
                content     TEXT NOT NULL,
                created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(lang, topic_id, native_lang)
            );

            CREATE TABLE IF NOT EXISTS progress (
                lang          TEXT NOT NULL,
                topic_id      TEXT NOT NULL,
                attempts      INTEGER DEFAULT 0,
                correct_count INTEGER DEFAULT 0,
                best_streak   INTEGER DEFAULT 0,
                last_played   TEXT,
                PRIMARY KEY (lang, topic_id)
            );

            CREATE TABLE IF NOT EXISTS xp (
                lang  TEXT PRIMARY KEY,
                total INTEGER DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS settings (
                key   TEXT PRIMARY KEY,
                value TEXT
            );

            -- ids of the phone's results, so that a resent one counts once
            CREATE TABLE IF NOT EXISTS applied_results (
                id         TEXT PRIMARY KEY,
                applied_at TEXT NOT NULL
            );
        """)
