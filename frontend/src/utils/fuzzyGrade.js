export function levenshtein(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
  return dp[m][n];
}

export function norm(s) {
  return s.trim().toLowerCase().replace(/[.,!?;:'"«»„"‟"']/g, "").replace(/\s+/g, " ").trim();
}

export function fuzzyGrade(userAns, correctAns, type) {
  const a = norm(userAns), c = norm(correctAns);
  if (type === "multiple_choice") {
    const ok = a === c || a.charAt(0) === c.charAt(0);
    return { grade: ok ? "correct" : "wrong" };
  }
  if (a === c) return { grade: "correct", similarity: 1 };
  const dist = levenshtein(a, c);
  const sim = 1 - dist / Math.max(a.length, c.length, 1);
  return { grade: sim >= 0.85 ? "correct" : sim >= 0.55 ? "close" : "wrong", similarity: sim };
}
