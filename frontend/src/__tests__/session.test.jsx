/**
 * Practice session behaviour: what the user sees and which URLs are called.
 * Fetch is globally mocked so no real network calls are made.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import App from "../App";

beforeEach(() => {
  let served = 0;
  global.fetch = vi.fn((url) => {
    let body = {};
    if (url === "/api/settings") body = { perSession: 3 };
    if (url === "/api/cache/stats") body = [];
    if (url === "/api/exercise") {
      served += 1;
      body = {
        exercise_id: served, type: "translation", question: `Question number ${served}`,
        correct_answer: "respuesta", explanation: "Because.", source: "cache", pool_size: 15,
      };
    }
    return Promise.resolve({ ok: true, statusText: "OK", json: () => Promise.resolve(body) });
  });
});

async function startSession() {
  render(<App />);
  fireEvent.click(await screen.findByText("Spanish"));
  fireEvent.click((await screen.findAllByText(/Start →/))[0]);
  await screen.findByText("Question number 1");
}

async function answerAndSelfGrade(n) {
  await screen.findByText(`Question number ${n}`);
  fireEvent.change(screen.getByPlaceholderText(/Type your translation/), { target: { value: "algo" } });
  fireEvent.click(screen.getByText("Reveal Answer →"));
  fireEvent.click(screen.getByText("✓ Yes"));
}

describe("Practice session", () => {
  it("starting a session does not queue extra exercises", async () => {
    await startSession();
    expect(fetch.mock.calls.some(([u]) => u === "/api/pregenerate")).toBe(false);
  });

  it("self-graded questions count once", async () => {
    await startSession();
    await answerAndSelfGrade(1);
    fireEvent.click(screen.getByText("Next Question →"));
    await answerAndSelfGrade(2);
    expect(screen.getByText("2/3")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Next Question →"));
    await answerAndSelfGrade(3);
    expect(screen.getByText("See Results →")).toBeInTheDocument();
  });
});
