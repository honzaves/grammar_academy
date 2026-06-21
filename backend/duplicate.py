import re


def _normalise(s: str) -> str:
    """Lowercase, strip punctuation/whitespace for comparison."""
    return re.sub(r"[\s\W]+", " ", s.lower()).strip()


def _levenshtein(a: str, b: str) -> int:
    m, n = len(a), len(b)
    if m < n:
        a, b, m, n = b, a, n, m
    row = list(range(n + 1))
    for i in range(1, m + 1):
        prev = row[0]
        row[0] = i
        for j in range(1, n + 1):
            temp = row[j]
            row[j] = prev if a[i-1] == b[j-1] else 1 + min(row[j], row[j-1], prev)
            prev = temp
    return row[n]


def _similarity(a: str, b: str) -> float:
    a, b = _normalise(a), _normalise(b)
    if not a or not b:
        return 0.0
    dist = _levenshtein(a, b)
    return 1.0 - dist / max(len(a), len(b))


def is_near_duplicate(new_question: str, existing_questions: list[str],
                      threshold: float = 0.85) -> bool:
    """Return True if new_question is too similar to any existing one."""
    n = _normalise(new_question)
    for eq in existing_questions:
        if _similarity(n, _normalise(eq)) >= threshold:
            return True
    return False
