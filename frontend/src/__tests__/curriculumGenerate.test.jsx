/**
 * The generate buttons in the curriculum view.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import CurriculumView from "../views/CurriculumView";
import BulkProgress from "../components/BulkProgress";
import { resetBulk } from "../utils/bulkGenerate";

const ok = (body) => Promise.resolve({ ok: true, statusText: "OK", json: () => Promise.resolve(body) });

const view = (lang = "es", canGenerate = true) => render(
  <CurriculumView lang={lang} progress={{}} xp={{}} cfg={{ nativeLang: "en", types: [] }}
    onStart={() => {}} onBack={() => {}} canGenerate={canGenerate} />
);

const tick = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));

afterEach(() => {
  resetBulk();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Curriculum generation", () => {
  it("has no generate buttons when they are switched off", () => {
    view("es", false);
    expect(screen.getAllByText("Start →").length).toBeGreaterThan(5);
    expect(screen.queryByText(/Generat/)).not.toBeInTheDocument();
  });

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
    expect(screen.getByText(/Generation finished with gaps/)).toBeInTheDocument();
    expect(screen.queryByText("✓ Generation complete")).not.toBeInTheDocument();
    expect(screen.getByText("＋ Generate missing")).toBeEnabled();
  });
});

describe("A bulk run outlives the view", () => {
  const start = () => {
    vi.useFakeTimers();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    // the first fill never finishes
    global.fetch = vi.fn((url, opts) => ok(
      opts?.method === "POST" ? { new_target: 50 } : { running: true, cached: 3 }
    ));
    const first = view("es");
    fireEvent.click(screen.getByText("＋ Generate missing"));
    return first;
  };
  const bulkButtons = () => [
    screen.getByText("＋ Generate missing"), screen.getByText("⟳ Reset & Generate All"),
  ];

  it("is shown again on return, can be cancelled, and stays until closed", async () => {
    const first = start();
    await tick(1_000);
    first.unmount();
    await tick(10_000);

    const second = view("es");
    expect(screen.getByText("Generating Spanish…")).toBeInTheDocument();
    bulkButtons().forEach(b => expect(b).toBeDisabled());

    fireEvent.click(screen.getByText("Cancel"));
    expect(screen.getByText("Cancelling…")).toBeDisabled();
    await tick(5_000);
    expect(screen.getByText("Generation cancelled")).toBeInTheDocument();
    bulkButtons().forEach(b => expect(b).toBeEnabled());
    const requests = global.fetch.mock.calls.length;
    await tick(60_000);
    expect(global.fetch.mock.calls.length).toBe(requests);

    second.unmount();
    view("es");
    expect(screen.getByText("Generation cancelled")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Close"));
    expect(screen.queryByText("Generation cancelled")).not.toBeInTheDocument();
  });

  it("blocks the bulk buttons of other languages and says which one is running", async () => {
    const first = start();
    await tick(1_000);
    first.unmount();

    view("fr");
    expect(screen.getByText("Generating Spanish…")).toBeInTheDocument();
    expect(screen.getByText(/Only one bulk run at a time\. This one is for Spanish\./)).toBeInTheDocument();
    bulkButtons().forEach(b => expect(b).toBeDisabled());
  });
});

describe("BulkProgress", () => {
  const topic = (id, extra) => ({
    id, title: `T ${id}`, level: "A1", theoryStatus: "done", exerciseStatus: "done",
    exerciseCount: 50, exerciseTarget: 50, ...extra,
  });
  const panel = (topics, extra) => render(
    <BulkProgress run={{ running: false, cancelled: false, topics, ...extra }}
      langName="Japanese" onCancel={() => {}} onClose={() => {}} />
  );

  it("says complete only when nothing failed or fell short", () => {
    panel([topic("a"), topic("b", { writing_system: true, exerciseCount: 0 })]);
    expect(screen.getByText("✓ Generation complete")).toBeInTheDocument();
    expect(screen.getByText("theory ✓")).toBeInTheDocument();
    expect(screen.queryByText(/below 50|failed/)).not.toBeInTheDocument();
  });

  it("counts topics below the target", () => {
    panel([topic("a", { exerciseCount: 15 }), topic("b", { exerciseCount: 30 })]);
    expect(screen.getByText("Generation finished with gaps")).toBeInTheDocument();
    expect(screen.getByText("2 / 2 topics done · 2 topics below 50")).toBeInTheDocument();
    expect(screen.getByText("theory ✓ · 15 / 50 exercises")).toBeInTheDocument();
  });

  it("counts failed topics", () => {
    panel([topic("a"), topic("b", { exerciseStatus: "error", exerciseCount: 12 })]);
    expect(screen.getByText("Generation finished with gaps")).toBeInTheDocument();
    expect(screen.getByText("1 / 2 topics done · 1 failed")).toBeInTheDocument();
  });
});
