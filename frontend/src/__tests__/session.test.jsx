/**
 * Practice session behaviour: what the user sees and which URLs are called.
 * Fetch is globally mocked so no real network calls are made.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import App from "../App";

let type, correctAnswer;     // of every exercise

beforeEach(() => {
  let served = 0;
  type = "translation";
  correctAnswer = "respuesta";
  global.fetch = vi.fn((url) => {
    let body = {};
    if (url === "/api/settings") body = { perSession: 3 };
    if (url === "/api/cache/stats") body = [];
    if (url === "/api/exercise") {
      served += 1;
      body = {
        exercise_id: served, type, question: `Question number ${served}`,
        correct_answer: correctAnswer, explanation: "Because.", source: "cache", pool_size: 15,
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

describe("Answer fields", () => {
  const field = () => screen.getByPlaceholderText(/^Type /);
  const enter = (value) => fireEvent.change(field(), { target: { value } });

  it.each(["fill_blank", "correction", "translation"])("%s: the keyboard changes nothing", async (kind) => {
    type = kind;
    await startSession();
    for (const [name, value] of Object.entries({
      autocorrect: "off", autocapitalize: "none", autocomplete: "off", spellcheck: "false",
    })) expect(field(), name).toHaveAttribute(name, value);
  });

  it("takes the iPhone's apostrophe for the stored one", async () => {
    type = "fill_blank";
    correctAnswer = "l'";
    await startSession();
    enter("l\u2019");
    fireEvent.click(screen.getByText("Check Answer →"));
    expect(screen.getByText("Correct!")).toBeInTheDocument();
  });

  // Safari sends the Enter that ends a composition after the end, with keyCode 229.
  describe.each(["fill_blank", "translation"])("%s", (kind) => {
    it.each([
      ["isComposing", { isComposing: true, keyCode: 13 }],
      ["keyCode 229", { isComposing: false, keyCode: 229 }],
    ])("Enter while composing (%s) does not submit", async (_, init) => {
      type = kind;
      await startSession();
      enter("respuesta");
      // true: nothing prevented the default, so the text is still taken over
      expect(fireEvent.keyDown(field(), { key: "Enter", ...init })).toBe(true);
      expect(field()).toBeEnabled();
      expect(screen.getByText(/^(Check|Reveal) Answer →$/)).toBeInTheDocument();
      fireEvent.keyDown(field(), { key: "Enter", keyCode: 13 });
      expect(screen.queryByText(/^(Check|Reveal) Answer →$/)).not.toBeInTheDocument();
    });
  });
});
