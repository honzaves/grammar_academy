/**
 * Unit tests for the TheoryPanel regenerate button.
 * Fetch is globally mocked so no real network calls are made.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import TheoryPanel from "../components/TheoryPanel";

const TOPIC = { id: "de_a1_1", title: "Der/Die/Das", desc: "Three grammatical genders" };

const OLD_THEORY = {
  source: "cache",
  summary: "Old summary.",
  sections: [{ title: "Sec", body: "Body text.", bullets: [] }],
  examples: [],
  mistakes: [],
};

const NEW_THEORY = { ...OLD_THEORY, source: "live", summary: "New summary." };

const ok  = (body) => Promise.resolve({ ok: true,  statusText: "OK",    json: () => Promise.resolve(body) });
const err = (statusText = "Boom") => Promise.resolve({ ok: false, statusText, json: () => Promise.resolve({}) });

function renderPanel(canGenerate = true) {
  return render(
    <TheoryPanel lang="de" level="A1" topic={TOPIC} nativeLang="en" model="test-model" onClose={() => {}}
      canGenerate={canGenerate} />
  );
}

beforeEach(() => {
  global.fetch = vi.fn(() => ok(OLD_THEORY));
});

describe("TheoryPanel regenerate", () => {
  it("shows the Regenerate button once the lesson has loaded", async () => {
    renderPanel();
    expect(screen.queryByText(/Regenerate/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Old summary.")).toBeInTheDocument());
    expect(screen.getByText(/Regenerate/)).toBeInTheDocument();
  });

  it("has no Regenerate button when the generate buttons are switched off", async () => {
    renderPanel(false);
    expect(await screen.findByText("Old summary.")).toBeInTheDocument();
    expect(screen.queryByText(/Regenerate/)).not.toBeInTheDocument();
  });

  it("sends force:false on mount and force:true on regenerate, then shows the new lesson", async () => {
    global.fetch = vi.fn()
      .mockImplementationOnce(() => ok(OLD_THEORY))
      .mockImplementationOnce(() => ok(NEW_THEORY));
    renderPanel();
    await waitFor(() => expect(screen.getByText("Old summary.")).toBeInTheDocument());

    fireEvent.click(screen.getByText(/Regenerate/));
    await waitFor(() => expect(screen.getByText("New summary.")).toBeInTheDocument());

    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).force).toBe(false);
    expect(JSON.parse(global.fetch.mock.calls[1][1].body).force).toBe(true);
  });

  it("shows the loading spinner while regenerating", async () => {
    let resolveSecond;
    global.fetch = vi.fn()
      .mockImplementationOnce(() => ok(OLD_THEORY))
      .mockImplementationOnce(() => new Promise((res) => { resolveSecond = res; }));
    renderPanel();
    await waitFor(() => expect(screen.getByText("Old summary.")).toBeInTheDocument());

    fireEvent.click(screen.getByText(/Regenerate/));
    await waitFor(() => expect(screen.getByText(/Generating lesson/)).toBeInTheDocument());
    expect(screen.queryByText("Old summary.")).not.toBeInTheDocument();

    resolveSecond({ ok: true, statusText: "OK", json: () => Promise.resolve(NEW_THEORY) });
    await waitFor(() => expect(screen.getByText("New summary.")).toBeInTheDocument());
  });

  it("restores the old lesson with an error banner when regeneration fails", async () => {
    global.fetch = vi.fn()
      .mockImplementationOnce(() => ok(OLD_THEORY))
      .mockImplementationOnce(() => err());
    renderPanel();
    await waitFor(() => expect(screen.getByText("Old summary.")).toBeInTheDocument());

    fireEvent.click(screen.getByText(/Regenerate/));
    await waitFor(() => expect(screen.getByText(/Could not load theory/)).toBeInTheDocument());
    expect(screen.getByText("Old summary.")).toBeInTheDocument();
  });
});

describe("TheoryPanel errors", () => {
  it("shows the reason", async () => {
    global.fetch = vi.fn(() => err());
    renderPanel();
    expect(await screen.findByText("Could not load theory: Boom")).toBeInTheDocument();
  });

  it("is not blank when the error has no message", async () => {
    global.fetch = vi.fn(() => err(""));
    renderPanel();
    expect(await screen.findByText("Could not load theory.")).toBeInTheDocument();
  });
});
