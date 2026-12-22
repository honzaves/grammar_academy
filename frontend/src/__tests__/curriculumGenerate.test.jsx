/**
 * The generate buttons in the curriculum view.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import CurriculumView from "../views/CurriculumView";

const ok = (body) => Promise.resolve({ ok: true, statusText: "OK", json: () => Promise.resolve(body) });

const view = (lang = "es") => render(
  <CurriculumView lang={lang} progress={{}} xp={{}} cfg={{ nativeLang: "en", types: [] }}
    onStart={() => {}} onBack={() => {}} />
);

const tick = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Curriculum generation", () => {
  it("Generate more shows progress until the fill finishes", async () => {
    vi.useFakeTimers();
    let running = true;
    global.fetch = vi.fn((url, opts) => ok(
      opts?.method === "POST" ? { ok: true, current: 5, new_target: 15 }
                              : { running, cached: running ? 8 : 15 }
    ));
    view();
    fireEvent.click(screen.getAllByText("⟳ Generate more")[0]);
    await tick(60_000);   // the count stands still far longer than the old 25 s cut-off
    expect(screen.getByText("8 / 15")).toBeInTheDocument();
    expect(screen.getByText("Generating…")).toBeDisabled();
    running = false;
    await tick(5_000);
    expect(screen.queryByText("Building exercise pool…")).not.toBeInTheDocument();
    expect(screen.queryByText("Generating…")).not.toBeInTheDocument();
  });

  it("stops watching a fill when the view is left", async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn(() => ok({ running: true, cached: 1, current: 0, new_target: 10 }));
    const { unmount } = view();
    fireEvent.click(screen.getAllByText("⟳ Generate more")[0]);
    await tick(5_000);
    unmount();
    const before = global.fetch.mock.calls.length;
    await tick(60_000);
    expect(global.fetch.mock.calls.length).toBe(before);
  });

  it("Generate missing asks first and does nothing when declined", () => {
    global.fetch = vi.fn(() => ok({}));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    view();
    fireEvent.click(screen.getByText("＋ Generate missing"));
    expect(confirm).toHaveBeenCalledWith(
      "Generate missing content for Spanish?\n\n" +
      "• Keeps everything you have\n" +
      "• Adds a lesson where there is none\n" +
      "• Tops up each topic to 50 exercises\n\n" +
      "This can take hours. The tab must stay open."
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["＋ Generate missing", { deletes: false, script: true }],
    ["⟳ Reset & Generate All", { deletes: true, script: false }],
  ])("%s deletes and covers script topics accordingly", async (button, expected) => {
    vi.useFakeTimers();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    global.fetch = vi.fn(() => ok({ running: false, cached: 50 }));
    view("ja");
    fireEvent.click(screen.getByText(button));
    await tick(1_000);
    const calls = global.fetch.mock.calls;
    expect(calls.some(([, opts]) => opts?.method === "DELETE")).toBe(expected.deletes);
    // ja_a1_0 is a writing-system topic
    expect(calls.some(([url, opts]) =>
      url.includes("ja_a1_0") || opts?.body?.includes('"ja_a1_0"'))).toBe(expected.script);
  });

  it("reports failed topics instead of claiming the run completed", async () => {
    vi.useFakeTimers();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    // every fill ends with nothing
    global.fetch = vi.fn(() => ok({ running: false, cached: 0, new_target: 50 }));
    view();
    fireEvent.click(screen.getByText("＋ Generate missing"));
    expect(screen.getByText("＋ Generate missing")).toBeDisabled();
    expect(screen.getByText("⟳ Reset & Generate All")).toBeDisabled();
    await tick(60_000);
    expect(screen.getByText(/Finished with failures/)).toBeInTheDocument();
    expect(screen.queryByText("✓ Generation complete")).not.toBeInTheDocument();
    expect(screen.getByText("＋ Generate missing")).toBeEnabled();
  });
});
