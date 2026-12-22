/**
 * The whole app in phone mode, against a fake IndexedDB and a fake Mac: what the user sees and
 * which requests are made. The last part checks the Mac: what must stay as it was there, and
 * what a tab reads again when the user comes back to it.
 *
 * Every test starts the app anew. It fails on any request but the two offline ones, on React
 * warnings and on console warnings not listed in `expectedWarnings`. Only Date is faked:
 * fake-indexeddb needs the real timers.
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { StrictMode } from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, within, fireEvent, waitFor, act, cleanup } from "@testing-library/react";

const SYNC = "/api/offline/sync";
const CONTENT = "/api/offline/content";
const HOW_TO_DOWNLOAD = "Open this once with the Mac running to download your exercises.";
const UNREADABLE = "This phone's storage could not be read.";
const NOT_REACHABLE = "The Mac is not reachable right now.";
const NOT_SAVED = "A result could not be saved.";
const DISK_FULL = new Error("disk full");
const NOT_HERE = "Not on this phone yet";

// Titles of es_a1_1 to es_a1_4
const [FULL, EMPTY, LESSON_ONLY, EXERCISE_ONLY] = [
  "Subject Pronouns & Tú / Usted", "Ser vs Estar", "Articles (el/la/un/una)", "Noun Gender & Adjective Agreement",
];

const exercise = (id, topic_id = "es_a1_1") => ({
  id, lang: "es", level: "A1", topic_id, type: "fill_blank", question: `Question ${id}`,
  options: [], correct_answer: "respuesta", explanation: "Because.",
});
const lesson = (topic_id = "es_a1_1", over = {}) => ({
  lang: "es", topic_id, native_lang: "English",
  content: { summary: `Lesson ${topic_id}.`, sections: [], examples: [], mistakes: [] }, ...over,
});

const json = (body) => new Response(JSON.stringify(body));
const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};

let mac;                // the fake Mac
let App, phone;         // the app and its phoneData, new for each test
let expectedWarnings;

function fakeMac() {
  return {
    down: false,
    hold: null,         // a promise the next sync answers wait for
    batches: [],        // the results of each sync request
    progress: {}, xp: {}, settings: {},
    content: { version: "1-a", exercises: [exercise(1), exercise(2), exercise(3)], theory: [lesson()] },
    async sync(results) {
      this.batches.push(results);
      await this.hold;
      if (this.down) throw new TypeError("Failed to fetch");
      for (const r of results) {
        const topics = this.progress[r.lang] ??= {};
        const old = topics[r.topic_id] ?? { attempts: 0, correct: 0, best_streak: 0 };
        topics[r.topic_id] = {
          attempts: old.attempts + 1, correct: old.correct + (r.correct ? 1 : 0),
          best_streak: Math.max(old.best_streak, r.streak),
        };
        this.xp[r.lang] = (this.xp[r.lang] ?? 0) + r.xp;
      }
      const { progress, xp, settings, content } = this;
      return json({
        applied: results.map(r => r.id), rejected: [], uses: {},
        progress, xp, settings, content_version: content.version,
      });
    },
  };
}

const urls = () => fetch.mock.calls.map(([url]) => url);

/** What is really waiting in the database, read without the app's code. */
const outbox = () => act(async () => {      // the app may update itself meanwhile
  const request = (r) => new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const db = await request(indexedDB.open("grammar-offline"));
  try { return await request(db.transaction("outbox").objectStore("outbox").getAll()); }
  finally { db.close(); }
});

/** Let everything that is under way finish, to show that something does not happen. */
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 40)));

const click = (text) => fireEvent.click(screen.getByText(text));
const card = (title) => within(screen.getByText(title).closest(".card"));
/** All text on the page, without the CSS. */
const body = () => {
  const copy = document.body.cloneNode(true);
  copy.querySelectorAll("style").forEach(style => style.remove());
  return copy.textContent;
};

/** Open the app and wait until it has a copy of everything. */
async function openSynced() {
  const view = render(<App />);
  await screen.findByText(/synced 22 Dec/);
  return view;
}

/** From the home screen to the topics, once it is known what can be opened. */
async function openTopics() {
  click("Spanish");
  await waitFor(() => expect(card(FULL).getByText(/Start →|Practice →/)).toBeEnabled());
}

async function startSession(title = FULL) {
  await openTopics();
  fireEvent.click(card(title).getByText(/Start →|Practice →/));
  await screen.findByText(/^Question \d/);
}

function answer(text = "respuesta") {
  fireEvent.change(screen.getByPlaceholderText(/Type the missing word/), { target: { value: text } });
  click("Check Answer →");
}

async function next() {
  const before = screen.getByText(/^Question \d/).textContent;
  click(/^(Next Question →|Skip)$/);
  await waitFor(() => expect(screen.queryByText(before)).not.toBeInTheDocument());
  await waitFor(() => expect(body()).toMatch(/Question \d|XP Earned/));
}

/** Make the next result fail to be saved, once `when` is resolved. */
const failRecord = (when) => {
  expectedWarnings = ["A result could not be saved"];
  vi.spyOn(phone, "record").mockImplementationOnce(async () => { await when; throw DISK_FULL; });
};

async function openSettings() {
  click(/⚙ Settings/);
  await screen.findByRole("heading", { name: "Settings" });
}

const slide = (value) => fireEvent.change(screen.getByRole("slider"), { target: { value } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 22, 12) });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  expectedWarnings = [];
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
});

afterEach(() => {
  history.replaceState({}, "", "/");
  vi.useRealTimers();
});

describe("on the phone", () => {
  beforeEach(async () => {
    history.pushState({}, "", "/?phone=1");
    mac = fakeMac();
    global.fetch = vi.fn(async (url, options) => {
      if (url === SYNC) return mac.sync(JSON.parse(options.body).results);
      if (url === CONTENT) return json(mac.content);
      throw new Error(`The phone must not call ${url}`);
    });
    App = (await import("../App")).default;
    phone = (await import("../data/phone")).phoneData;
  });

  afterEach(async () => {
    cleanup();
    const warnings = [...new Set(console.warn.mock.calls.map(([message]) => message))];
    const errors = console.error.mock.calls.map(([message]) => message);
    vi.restoreAllMocks();
    Object.assign(mac, { hold: null, down: false });
    await phone.sync();     // a sync still running must not reach the next test
    expect(urls().filter(url => url !== SYNC && url !== CONTENT)).toEqual([]);
    expect(errors).toEqual([]);
    expect(warnings.sort()).toEqual(expectedWarnings);
  });

  // ── home ────────────────────────────────────────────────────────────────────

  it("home shows the copy status", async () => {
    render(<App />);
    expect(await screen.findByText("3 exercises, 1 lesson · synced 22 Dec")).toBeInTheDocument();
    expect(screen.queryByText(/Cannot reach the backend/)).not.toBeInTheDocument();
  });

  it("before the first sync it says how to download", async () => {
    const answering = deferred();
    Object.assign(mac, { down: true, hold: answering.promise });
    render(<App />);
    expect(await screen.findByText(HOW_TO_DOWNLOAD)).toBeInTheDocument();
    answering.resolve();
    expect(await screen.findByText(`${HOW_TO_DOWNLOAD} ${NOT_REACHABLE}`)).toBeInTheDocument();
    await settle();
    expect(screen.queryByText(/Cannot reach the backend/)).not.toBeInTheDocument();
    click("Spanish");
    expect((await screen.findAllByText(NOT_HERE)).length).toBeGreaterThan(5);
    screen.getAllByText("Start →").forEach(button => expect(button).toBeDisabled());
  });

  it("shows no status until the stored data has been read", async () => {
    const reading = deferred(), load = phone.load;
    vi.spyOn(phone, "load").mockImplementation(async () => { await reading.promise; return load(); });
    render(<App />);
    await settle();
    expect(body()).not.toMatch(/Open this once|exercises,|storage|backend/);
    reading.resolve();
    expect(await screen.findByText(/synced 22 Dec/)).toBeInTheDocument();
  });

  it("says so when the storage cannot be read", async () => {
    expectedWarnings = ["The phone's storage could not be read", "The sync could not use the phone's storage"];
    indexedDB.open = () => { throw new Error("no storage"); };
    render(<App />);
    expect(await screen.findByText(UNREADABLE)).toBeInTheDocument();
    expect(body()).not.toMatch(/Open this once|Cannot reach the backend/);
    await openSettings();
    expect(screen.getByText(UNREADABLE)).toBeInTheDocument();
    await settle();
    globalThis.indexedDB = new IDBFactory();
  });

  it("keeps what is on screen when the storage cannot be read any more", async () => {
    mac.progress = { es: { es_a1_1: { attempts: 4, correct: 3, best_streak: 2 } } };
    mac.settings = { perSession: 5 };
    await openSynced();
    const nothing = { exercises: 0, lessons: 0, syncedAt: null, waiting: 0, reachable: true };
    const load = vi.spyOn(phone, "load")
      .mockResolvedValue({ ok: false, progress: {}, xp: {}, settings: {}, status: nothing });
    fireEvent(document, new Event("visibilitychange"));
    expect(await screen.findByText(UNREADABLE)).toBeInTheDocument();
    expect(screen.queryByText(/synced|Open this once/)).not.toBeInTheDocument();
    expect(screen.getByText("1/81 topics started")).toBeInTheDocument();
    await openTopics();
    expect(card(FULL).getByText("4 tries · 75% correct")).toBeInTheDocument();

    await settle();
    load.mockRestore();
    fireEvent(document, new Event("visibilitychange"));
    click("← Back");
    expect(await screen.findByText(/synced 22 Dec/)).toBeInTheDocument();
    expect(screen.queryByText(UNREADABLE)).not.toBeInTheDocument();
  });

  /** Take over load(): each call gets the next of `answers`, to be resolved by hand. */
  function holdLoads() {
    const held = { answers: [], changed: null };
    vi.spyOn(phone, "start").mockReturnValue(() => {});
    vi.spyOn(phone, "subscribe").mockImplementation(listener => { held.changed = listener; return () => {}; });
    vi.spyOn(phone, "load").mockImplementation(() => {
      const answer = deferred();
      held.answers.push(answer);
      return answer.promise;
    });
    return held;
  }
  const having = (exercises) => ({
    ok: true, progress: {}, xp: {}, settings: {},
    status: { exercises, lessons: 0, syncedAt: Date.now(), waiting: 0, reachable: true },
  });

  it("an older answer never replaces a newer one", async () => {
    const held = holdLoads(), { answers } = held;
    render(<App />);
    held.changed();
    held.changed();
    expect(answers).toHaveLength(3);
    answers[1].resolve(having(2));      // newer than anything on screen, so it is shown
    expect(await screen.findByText(/^2 exercises/)).toBeInTheDocument();
    answers[0].resolve(having(1));
    await settle();
    expect(screen.getByText(/^2 exercises/)).toBeInTheDocument();
    answers[2].resolve(having(3));
    expect(await screen.findByText(/^3 exercises/)).toBeInTheDocument();
  });

  it("an answer for an effect that was undone counts for nothing", async () => {
    const { answers } = holdLoads();
    render(<StrictMode><App /></StrictMode>);
    expect(answers).toHaveLength(2);
    answers[1].resolve(having(2));
    expect(await screen.findByText(/^2 exercises/)).toBeInTheDocument();
    answers[0].resolve(having(1));
    await settle();
    expect(screen.getByText(/^2 exercises/)).toBeInTheDocument();
  });

  it("stops following when it is closed", async () => {
    const { unmount } = await openSynced();
    await settle();
    unmount();
    const load = vi.spyOn(phone, "load");
    const before = urls().length;
    fireEvent(document, new Event("visibilitychange"));
    fireEvent(window, new Event("online"));
    await phone.saveSettings({ perSession: 4 });
    expect(load).not.toHaveBeenCalled();
    expect(urls()).toHaveLength(before);
  });

  // ── topics ──────────────────────────────────────────────────────────────────

  it("topics without content cannot be opened", async () => {
    await openSynced();
    await openTopics();
    expect(card(EMPTY).getByText("Start →")).toBeDisabled();
    expect(card(EMPTY).getByText("📖 Theory")).toBeDisabled();
    expect(card(EMPTY).getByText(NOT_HERE)).toBeInTheDocument();
    expect(card(FULL).getByText("📖 Theory")).toBeEnabled();
    expect(card(FULL).queryByText(NOT_HERE)).not.toBeInTheDocument();
  });

  it("shows exercise counts", async () => {
    await openSynced();
    await openTopics();
    expect(card(FULL).getByText("3 exercises")).toBeInTheDocument();
  });

  it("disables only the button that has nothing to open", async () => {
    mac.content.exercises.push(exercise(4, "es_a1_4"));
    mac.content.theory.push(lesson("es_a1_3"));
    await openSynced();
    await openTopics();
    const buttons = (title) => [card(title).getByText("Start →").disabled, card(title).getByText("📖 Theory").disabled];
    expect(card(LESSON_ONLY).getByText("0 exercises")).toBeInTheDocument();
    expect(buttons(LESSON_ONLY)).toEqual([true, false]);
    expect(card(EXERCISE_ONLY).getByText("1 exercise")).toBeInTheDocument();
    expect(buttons(EXERCISE_ONLY)).toEqual([false, true]);
  });

  it("looks lessons up in the explanation language", async () => {
    mac.settings = { nativeLang: "fr" };
    await openSynced();
    await openTopics();
    expect(card(FULL).getByText("📖 Theory")).toBeDisabled();
    expect(card(FULL).getByText("3 exercises")).toBeInTheDocument();
  });

  it("shows no count for script topics", async () => {
    mac.content.theory.push(lesson("ja_a1_0", { lang: "ja" }));
    mac.content.exercises.push({ ...exercise(9, "ja_a1_1"), lang: "ja" });    // no use without its lesson
    await openSynced();
    click("Japanese");
    const [hiragana, katakana] = ["Writing System: Hiragana", "Writing System: Katakana"];
    await waitFor(() => expect(card(hiragana).getByText("📖 Learn script")).toBeEnabled());
    expect(card(hiragana).queryByText(/exercise|Not on this phone/)).not.toBeInTheDocument();
    expect(card(katakana).getByText("📖 Learn script")).toBeDisabled();
    expect(card(katakana).getByText(NOT_HERE)).toBeInTheDocument();
    expect(card(katakana).queryByText(/\d exercise/)).not.toBeInTheDocument();
  });

  it("says nothing about topics until it knows what is there", async () => {
    await openSynced();
    const counting = deferred(), counts = phone.counts;
    vi.spyOn(phone, "counts").mockImplementation(async (q) => { await counting.promise; return counts(q); });
    click("Spanish");
    await settle();
    expect(screen.queryByText(/Not on this phone|\d exercises?$/)).not.toBeInTheDocument();
    [...screen.getAllByText("Start →"), ...screen.getAllByText("📖 Theory")]
      .forEach(button => expect(button).toBeDisabled());
    counting.resolve();
    expect(await screen.findByText("3 exercises")).toBeInTheDocument();
  });

  it("does not show one language's counts for another", async () => {
    await openSynced();
    await openTopics();
    click("← Back");
    const counting = deferred(), counts = phone.counts;
    vi.spyOn(phone, "counts").mockImplementation(async (q) => { await counting.promise; return counts(q); });
    click("French");
    expect(screen.queryByText(NOT_HERE)).not.toBeInTheDocument();
    counting.resolve();
    expect((await screen.findAllByText(NOT_HERE)).length).toBeGreaterThan(5);
  });

  it("refreshes the counts when new content arrives", async () => {
    await openSynced();
    await openTopics();
    mac.content = { ...mac.content, version: "1-b", exercises: [...mac.content.exercises, exercise(5, "es_a1_2")] };
    fireEvent(document, new Event("visibilitychange"));
    expect(await card(EMPTY).findByText("1 exercise")).toBeInTheDocument();
    expect(card(EMPTY).getByText("Start →")).toBeEnabled();
  });

  // ── session ─────────────────────────────────────────────────────────────────

  it.each([["", false], [" in StrictMode", true]])("plays a whole session from the phone's copy%s", async (_, strict) => {
    render(strict ? <StrictMode><App /></StrictMode> : <App />);
    await screen.findByText(/synced 22 Dec/);
    await settle();
    mac.down = true;
    const requests = mac.batches.length;

    await startSession();
    expect(screen.getByText("0/10")).toBeInTheDocument();       // 10 questions chosen, 3 available
    const questions = new Set();
    for (let i = 0; i < 3; i++) {
      questions.add(screen.getByText(/^Question \d/).textContent);
      answer();
      await next();
    }
    expect(questions.size).toBe(3);
    expect(screen.getByText("3/3")).toBeInTheDocument();
    expect(screen.getByText("+45")).toBeInTheDocument();        // 10 + 15 + 20

    // The end of the session starts a sync, which has all three results.
    await waitFor(() => expect(mac.batches.length).toBe(requests + 1));
    expect(mac.batches.at(-1)).toHaveLength(3);
    await waitFor(async () => expect(await outbox()).toHaveLength(3));
    expect((await outbox()).map(r => r.exercise_id).sort()).toEqual([1, 2, 3]);

    click("Home");
    expect(await screen.findByText(
      "3 exercises, 1 lesson · synced 22 Dec · 3 results waiting · Mac not reachable")).toBeInTheDocument();
    expect(new Set(urls())).toEqual(new Set([SYNC, CONTENT]));
  });

  it("skipping every question ends on the results page", async () => {
    await openSynced();
    await startSession();
    for (let i = 0; i < 3; i++) await next();
    expect(screen.getByText("0/0")).toBeInTheDocument();
    expect(await outbox()).toEqual([]);
    await settle();
  });

  it("ends after the chosen number of questions", async () => {
    mac.content.exercises.push(exercise(4));
    mac.settings = { perSession: 3 };
    await openSynced();
    await startSession();
    for (let i = 0; i < 2; i++) { answer(); await next(); }
    answer();
    click("See Results →");
    expect(await screen.findByText("3/3")).toBeInTheDocument();
    await settle();
  });

  it("counts a result once, before and after it is synced", async () => {
    mac.progress = { es: { es_a1_1: { attempts: 4, correct: 3, best_streak: 2 } } };
    mac.xp = { es: 45 };
    await openSynced();
    await settle();
    mac.down = true;
    await startSession();
    answer();
    await next();
    click("✕ End");
    click("← Topics");
    const total = () => {
      expect(card(FULL).getByText("5 tries · 80% correct")).toBeInTheDocument();
      expect(screen.getByText("55/100 xp")).toBeInTheDocument();
    };
    await waitFor(total);
    await settle();
    total();

    mac.down = false;
    fireEvent(document, new Event("visibilitychange"));
    await waitFor(async () => expect(await outbox()).toEqual([]));
    await settle();
    total();
    expect(mac.progress.es.es_a1_1.attempts).toBe(5);
  });

  it.each(["✕ End", "Next Question →"])("the sync at the end (%s) waits for every result", async (last) => {
    mac.content.exercises = [exercise(1), exercise(2)];
    await openSynced();
    await settle();
    const requests = mac.batches.length;
    const saving = deferred(), record = phone.record;
    vi.spyOn(phone, "record").mockImplementationOnce(async (r) => { await saving.promise; return record(r); });
    await startSession();
    answer();           // this one takes long, the next one doesn't
    await next();
    answer();
    click(last);
    await screen.findByText("XP Earned");
    await settle();
    expect(mac.batches).toHaveLength(requests);
    saving.resolve();
    await waitFor(() => expect(mac.batches).toHaveLength(requests + 1));
    expect(mac.batches.at(-1)).toHaveLength(2);
    await settle();
  });

  it("says so when a result cannot be saved", async () => {
    await openSynced();
    await settle();
    await startSession();
    const requests = mac.batches.length;
    failRecord();
    answer();
    expect(await screen.findByText(NOT_SAVED)).toBeInTheDocument();
    expect(console.warn).toHaveBeenCalledWith("A result could not be saved", DISK_FULL);
    expect(screen.getByText("Next Question →")).toBeInTheDocument();
    await next();
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
    answer();
    await settle();
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
    click("✕ End");
    expect(await screen.findByText("2/2")).toBeInTheDocument();     // the session's own score
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
    await waitFor(() => expect(mac.batches).toHaveLength(requests + 1));
    expect(mac.batches.at(-1)).toHaveLength(1);
    await settle();
  });

  it("a result that could not be saved is not in the totals", async () => {
    await openSynced();
    await settle();
    await startSession();
    failRecord();
    answer();
    await screen.findByText(NOT_SAVED);
    click(/Curriculum/);
    expect(card(FULL).getByText("Not started")).toBeInTheDocument();
    expect(screen.getByText("0/100 xp")).toBeInTheDocument();
  });

  it("reports a result that fails only after the user has moved on", async () => {
    await openSynced();
    await startSession();
    const saving = deferred();
    failRecord(saving.promise);
    answer();
    await next();
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
    saving.resolve();
    expect(await screen.findByText(NOT_SAVED)).toBeInTheDocument();
    await next();
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
  });

  it("a save that fails while the next question loads is not hidden by its arrival", async () => {
    await openSynced();
    await startSession();
    const saving = deferred(), reading = deferred(), nextExercise = phone.nextExercise;
    failRecord(saving.promise);
    vi.spyOn(phone, "nextExercise").mockImplementationOnce(async (q) => { await reading.promise; return nextExercise(q); });
    answer();
    click("Next Question →");
    saving.resolve();
    expect(await screen.findByText(NOT_SAVED)).toBeInTheDocument();
    expect(screen.getByText("Fetching question…")).toBeInTheDocument();
    reading.resolve();
    await screen.findByText(/^Question \d/);
    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
    await next();
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
  });

  it.each([
    ["ended early", "✕ End", 10, [1, 2]],
    ["no exercise left", "Next Question →", 10, [1]],
    ["all questions answered", "See Results →", 1, [1, 2]],
  ])("the results page says that a result could not be saved: %s", async (_, button, perSession, ids) => {
    mac.settings = { perSession };
    mac.content.exercises = ids.map(id => exercise(id));
    await openSynced();
    await startSession();
    failRecord();
    answer();
    await screen.findByText(NOT_SAVED);
    click(button);
    await screen.findByText("XP Earned");
    await settle();
    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
    click("↺ Retry Topic");
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
    await screen.findByText(/^Question \d/);
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
  });

  it("the results page also says so when the save fails after it has opened", async () => {
    await openSynced();
    await startSession();
    const saving = deferred();
    failRecord(saving.promise);
    answer();
    click("✕ End");
    await screen.findByText("XP Earned");
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
    saving.resolve();
    expect(await screen.findByText(NOT_SAVED)).toBeInTheDocument();
    await settle();
  });

  /** A session with a failed save showing, whose next question is still on its way. */
  async function failThenAsk() {
    await openSynced();
    await startSession();
    const question = {};
    question.arrival = new Promise((resolve, reject) => Object.assign(question, { resolve, reject }));
    vi.spyOn(phone, "nextExercise").mockImplementationOnce(() => question.arrival);
    failRecord();
    answer();
    await screen.findByText(NOT_SAVED);
    click("Next Question →");
    expect(screen.getByText("Fetching question…")).toBeInTheDocument();
    return question;
  }
  const LATE = { exercise_id: 99, type: "fill_blank", question: "Question 99" };

  it.each([
    ["a question", (question) => question.resolve(LATE)],
    ["no question", (question) => question.resolve(null)],
    ["an error", (question) => {
      expectedWarnings.push("The next exercise could not be read");
      question.reject(new Error("lost"));
    }],
  ])("%s arriving after ✕ End changes nothing on the results page", async (_, arrive) => {
    const question = await failThenAsk();
    click("✕ End");
    await screen.findByText("XP Earned");
    await settle();
    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
    const before = body();
    arrive(question);
    await settle();
    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
    expect(body()).toBe(before);
  });

  it.each([
    ["Curriculum", () => click(/Curriculum/)],
    ["the logo", () => { click("Grammar Academy"); click("Spanish"); }],
    ["Settings", () => { click(/⚙ Settings/); click("Cancel"); }],
  ])("a question arriving after leaving through %s is not in the next session", async (_, leave) => {
    const question = await failThenAsk();
    leave();
    question.resolve(LATE);
    await settle();
    expect(screen.queryByText(/Question 99|XP Earned/)).not.toBeInTheDocument();
    await waitFor(() => expect(card(FULL).getByText(/Start →|Practice →/)).toBeEnabled());
    fireEvent.click(card(FULL).getByText(/Start →|Practice →/));
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
    expect(await screen.findByText(/^Question [123]$/)).toBeInTheDocument();
    expect(screen.getByText("0/10")).toBeInTheDocument();
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
  });

  it.each([
    ["Retry Topic", () => click("↺ Retry Topic")],
    ["the topics", () => { click("← Topics"); fireEvent.click(card(FULL).getByText(/Start →|Practice →/)); }],
  ])("a failure from an earlier session does not appear in a new one, started from %s", async (_, restart) => {
    await openSynced();
    await startSession();
    const saving = deferred();
    failRecord(saving.promise);
    answer();
    click("✕ End");
    restart();
    await screen.findByText(/^Question \d/);
    saving.resolve();
    await settle();
    expect(console.warn).toHaveBeenCalledWith("A result could not be saved", DISK_FULL);
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
    click("✕ End");
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
    await settle();
  });

  it("running out late does not take the user out of another screen", async () => {
    await openSynced();
    const late = deferred();
    vi.spyOn(phone, "nextExercise").mockImplementationOnce(() => late.promise);
    await openTopics();
    fireEvent.click(card(FULL).getByText("Start →"));
    click("Grammar Academy");
    late.resolve(null);
    await settle();
    expect(screen.queryByText("XP Earned")).not.toBeInTheDocument();
    expect(screen.getByText(/Choose a language/)).toBeInTheDocument();
  });

  it.each([["an exercise", { exercise_id: 99, type: "fill_blank", question: "Question 99" }], ["nothing", null]])(
    "a late answer (%s) for a session that was left does not disturb the next one", async (_, answered) => {
      await openSynced();
      const late = deferred(), later = deferred(), nextExercise = phone.nextExercise;
      vi.spyOn(phone, "nextExercise")
        .mockImplementationOnce(() => late.promise)
        .mockImplementationOnce(async (q) => { await later.promise; return nextExercise(q); });
      await openTopics();
      fireEvent.click(card(FULL).getByText("Start →"));
      click(/Curriculum/);
      fireEvent.click(card(FULL).getByText("Start →"));
      late.resolve(answered);
      await settle();
      expect(screen.getByText("Fetching question…")).toBeInTheDocument();
      expect(screen.queryByText(/^Question/)).not.toBeInTheDocument();
      later.resolve();
      expect(await screen.findByText(/^Question [123]$/)).toBeInTheDocument();
    });

  it("says in its own words when an exercise cannot be read", async () => {
    await openSynced();
    await openTopics();
    const lost = new Error("Connection to Indexed Database server lost");
    vi.spyOn(phone, "nextExercise").mockRejectedValueOnce(lost);
    expectedWarnings = ["The next exercise could not be read"];
    fireEvent.click(card(FULL).getByText("Start →"));
    expect(await screen.findByText(UNREADABLE)).toBeInTheDocument();
    expect(console.warn).toHaveBeenCalledWith("The next exercise could not be read", lost);
    click("↺ Try Again");
    expect(await screen.findByText(/^Question \d/)).toBeInTheDocument();
  });

  // ── lessons ─────────────────────────────────────────────────────────────────

  it("opens a lesson", async () => {
    await openSynced();
    await openTopics();
    const reading = deferred(), theory = phone.theory;
    vi.spyOn(phone, "theory").mockImplementation(async (q) => { await reading.promise; return theory(q); });
    fireEvent.click(card(FULL).getByText("📖 Theory"));
    expect(screen.getByText("Loading lesson…")).toBeInTheDocument();
    expect(body()).not.toMatch(/Generating lesson|large models/);
    reading.resolve();
    expect(await screen.findByText("Lesson es_a1_1.")).toBeInTheDocument();
    expect(screen.queryByText(/Regenerate/)).not.toBeInTheDocument();
  });

  it("says when a session's lesson is not there", async () => {
    mac.content.theory = [];
    await openSynced();
    await startSession();
    click("📖 theory");
    expect(await screen.findByText("This lesson isn't on this phone yet.")).toBeInTheDocument();
  });

  it.each(["Connection to Indexed Database server lost", ""])("says in its own words when a lesson cannot be read (%j)", async (message) => {
    await openSynced();
    await openTopics();
    const lost = new Error(message);
    vi.spyOn(phone, "theory").mockRejectedValueOnce(lost);
    expectedWarnings = ["The lesson could not be read"];
    fireEvent.click(card(FULL).getByText("📖 Theory"));
    expect(await screen.findByText(UNREADABLE)).toBeInTheDocument();
    expect(console.warn).toHaveBeenCalledWith("The lesson could not be read", lost);
  });

  it("offers no generation", async () => {
    await openSynced();
    const offers = /generat|reset|in the background|cached|live|model\b/i;
    expect(body()).not.toMatch(offers);
    await openTopics();
    expect(body()).not.toMatch(offers);
    fireEvent.click(card(FULL).getByText("📖 Theory"));
    await screen.findByText("Lesson es_a1_1.");
    expect(body()).not.toMatch(offers);
    click("✕");
    fireEvent.click(card(FULL).getByText("Start →"));
    await screen.findByText(/^Question \d/);
    expect(body()).not.toMatch(offers);
    answer("equivocado");
    expect(body()).not.toMatch(offers);
    click("✕ End");
    expect(body()).not.toMatch(offers);
    await openSettings();
    expect(body()).not.toMatch(offers);
    await settle();
  });

  // ── settings ────────────────────────────────────────────────────────────────

  it("settings show only questions and language", async () => {
    await openSynced();
    await settle();
    await openSettings();
    expect(screen.getByRole("slider")).toHaveValue("10");
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
    expect(screen.getByRole("combobox")).toHaveValue("en");
    expect(body()).not.toMatch(/Model|Exercise Types|Multiple Choice|Exercise Cache/);
    expect(screen.getByText("3 exercises, 1 lesson · synced 22 Dec")).toBeInTheDocument();

    const before = urls().length;
    click("Sync now");
    await waitFor(() => expect(screen.getByText("Sync now")).toBeEnabled());
    expect(urls().slice(before)).toEqual([SYNC]);
  });

  it("Sync now says so when the first sync fails, and downloads once it works", async () => {
    mac.down = true;
    render(<App />);
    await screen.findByText(HOW_TO_DOWNLOAD, { exact: false });
    await settle();
    await openSettings();
    click("Sync now");
    await waitFor(() => expect(screen.getByText("Sync now")).toBeEnabled());
    expect(screen.getByText(`${HOW_TO_DOWNLOAD} ${NOT_REACHABLE}`)).toBeInTheDocument();
    mac.down = false;
    click("Sync now");
    expect(await screen.findByText("3 exercises, 1 lesson · synced 22 Dec")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Sync now")).toBeEnabled());
  });

  it("starts from the Mac's settings and saves its own", async () => {
    mac.settings = { perSession: 5, nativeLang: "de", types: [], model: "m" };
    await openSynced();
    await openSettings();
    expect(screen.getByRole("slider")).toHaveValue("5");
    expect(screen.getByRole("combobox")).toHaveValue("de");
    slide(7);
    click("Save Settings");         // the missing types, which are not shown here, don't block it
    expect(await screen.findByText(/Choose a language/)).toBeInTheDocument();
    await settle();
    expect((await phone.load()).settings).toEqual({ perSession: 7, nativeLang: "de", types: [], model: "m" });
    await openSettings();
    expect(screen.getByRole("slider")).toHaveValue("7");
  });

  it("shows a sync it started until it ends, also after leaving the screen", async () => {
    await openSynced();
    await settle();
    const answering = deferred();
    mac.hold = answering.promise;
    await openSettings();
    click("Sync now");
    expect(screen.getByText("Syncing…")).toBeDisabled();
    click("Cancel");
    await openSettings();
    expect(screen.getByText("Syncing…")).toBeDisabled();
    mac.down = true;
    answering.resolve();
    expect(await screen.findByText("3 exercises, 1 lesson · synced 22 Dec · Mac not reachable")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Sync now")).toBeEnabled());
  });

  it("a sync does not discard what is being changed in the settings", async () => {
    mac.settings = { perSession: 5, nativeLang: "fr" };
    const answering = deferred();
    mac.hold = answering.promise;
    render(<App />);
    await openSettings();
    slide(20);
    answering.resolve();
    // What the user has not touched follows, or saving would overwrite it with the defaults.
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveValue("fr"));
    expect(screen.getByRole("slider")).toHaveValue("20");
    click("Save Settings");
    await screen.findByText(/Choose a language/);
    await settle();
    expect((await phone.load()).settings).toMatchObject({ perSession: 20, nativeLang: "fr" });
  });

  it("keeps settings that could not be saved until the app is closed", async () => {
    expectedWarnings = ["The settings could not be saved"];
    mac.settings = { perSession: 5 };
    await openSynced();
    await openSettings();
    slide(7);
    vi.spyOn(phone, "saveSettings").mockRejectedValueOnce(new Error("disk full"));
    click("Save Settings");
    await screen.findByText(/Choose a language/);
    const load = vi.spyOn(phone, "load");
    fireEvent(document, new Event("visibilitychange"));     // reads the old settings again
    await waitFor(() => expect(load).toHaveBeenCalled());
    await settle();
    await startSession();
    expect(screen.getByText("0/7")).toBeInTheDocument();
  });
});

// ── the Mac ───────────────────────────────────────────────────────────────────

describe("on the Mac", () => {
  let failing;      // urls that fail
  let stored;       // what the Mac has, by url
  let held;         // promises that answers wait for, by "METHOD url"
  let stopped;      // whether the server is

  beforeEach(async () => {
    [failing, held, stopped] = [[], {}, false];
    stored = { "/api/progress": { es: { es_a1_2: { attempts: 4, correct: 3, best_streak: 2 } } } };
    let served = 0;
    global.fetch = vi.fn(async (url, { method = "GET" } = {}) => {
      if (stopped) throw new TypeError("Failed to fetch");
      if (failing.includes(url)) return new Response("{}", { status: 500, statusText: "Server Error" });
      if (url === "/api/exercise") {
        served += 1;
        return json({ exercise_id: served, pool_size: 3, source: "live", ...exercise(served) });
      }
      const reply = json(stored[url] ?? (url === "/api/cache/stats" ? [] : {}));    // as of now
      await held[`${method} ${url}`];
      return reply;
    });
    App = (await import("../App")).default;
  });

  afterEach(() => {
    cleanup();
    const errors = console.error.mock.calls.map(([message]) => message);
    vi.restoreAllMocks();
    expect(errors).toEqual([]);
    expect(urls().filter(url => url.includes("offline"))).toEqual([]);
  });

  const openHome = async () => {
    render(<App />);
    await settle();
  };
  const openSession = async () => {
    await openHome();
    click("Spanish");
    fireEvent.click(card(FULL).getByText("Start →"));
    await screen.findByText("Question 1");
  };

  it("offers no generation unless the server switches it on", async () => {
    stored["/api/theory"] = { summary: "A lesson." };
    await openSession();
    click("📖 theory");
    expect(await screen.findByText("A lesson.")).toBeInTheDocument();
    expect(body()).not.toMatch(/Generat|Regenerat/);
    click("✕");
    click("🇪🇸 Curriculum");
    expect(card(FULL).getByText("Start →")).toBeEnabled();
    expect(body()).not.toMatch(/Generat|Regenerat/);
  });

  it("the Mac still offers generation when it is switched on", async () => {
    stored["/api/health"] = { generate_buttons: true };
    stored["/api/theory"] = { summary: "A lesson." };
    await openHome();
    expect(body()).not.toMatch(/synced|Open this once|storage/);
    click("Spanish");
    expect(screen.getByText("＋ Generate missing")).toBeEnabled();
    expect(screen.getByText("⟳ Reset & Generate All")).toBeEnabled();
    expect(screen.getAllByText("⟳ Generate more").length).toBeGreaterThan(5);
    fireEvent.click(card(FULL).getByText("📖 Theory"));
    expect(await screen.findByText("↻ Regenerate")).toBeInTheDocument();
    click("✕");
    expect(card(FULL).getByText("Start →")).toBeEnabled();
    expect(card(FULL).getByText("📖 Theory")).toBeEnabled();
    expect(screen.queryByText(/on this phone|\d exercises?$/)).not.toBeInTheDocument();
    await openSettings();
    await settle();
    expect(screen.getByText("Model")).toBeInTheDocument();
    expect(screen.queryByText("Sync now")).not.toBeInTheDocument();
  });

  it("makes the same requests as before", async () => {
    await openHome();
    const start = ["/api/health", "/api/progress", "/api/xp", "/api/settings"];
    expect(urls()).toEqual(start);
    click("Spanish");
    fireEvent.click(card(FULL).getByText("Start →"));
    await screen.findByText("Question 1");
    expect(screen.getByText("✦ live")).toBeInTheDocument();
    expect(screen.getByText(/generated in the background/)).toBeInTheDocument();
    answer();
    await settle();
    click("✕ End");
    await settle();
    expect(urls()).toEqual([...start, "/api/exercise", "/api/progress", "/api/xp"]);
    click("← Topics");      // the totals are updated without asking again
    expect(card(FULL).getByText("1 tries · 100% correct")).toBeInTheDocument();
    expect(screen.getByText("10/100 xp")).toBeInTheDocument();
    await openSettings();
    await settle();
    expect(urls().at(-1)).toBe("/api/cache/stats");
  });

  it("shows what it has when only the health check fails", async () => {
    failing = ["/api/health"];
    await openHome();
    expect(screen.getByText(/Cannot reach the backend/)).toBeInTheDocument();
    click("Spanish");
    expect(card(EMPTY).getByText("4 tries · 75% correct")).toBeInTheDocument();
  });

  it("a late lesson does not replace the one asked for since", async () => {
    const { default: TheoryPanel } = await import("../components/TheoryPanel");
    const answers = [];
    global.fetch = vi.fn(() => {
      const answer = deferred();
      answers.push(answer);
      return answer.promise;
    });
    const panel = (id) => <TheoryPanel lang="es" level="A1" topic={{ id, title: id, desc: "" }} onClose={() => {}} />;
    const { rerender } = render(panel("es_a1_1"));
    rerender(panel("es_a1_2"));
    answers[1].resolve(json(lesson("es_a1_2").content));
    expect(await screen.findByText("Lesson es_a1_2.")).toBeInTheDocument();
    answers[0].resolve(json(lesson("es_a1_1").content));
    await settle();
    expect(screen.getByText("Lesson es_a1_2.")).toBeInTheDocument();
  });

  it.each(["/api/progress", "/api/xp"])("says so when a result cannot be saved (%s)", async (url) => {
    await openSession();
    failing = [url];
    answer();
    expect(await screen.findByText(NOT_SAVED)).toBeInTheDocument();
    await next();
    expect(screen.getByText("Question 2")).toBeInTheDocument();
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
    answer();
    await screen.findByText(NOT_SAVED);
    click("✕ End");
    expect(await screen.findByText("2/2")).toBeInTheDocument();
    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
  });

  describe("coming back to the tab", () => {
    const comeBack = async () => {
      fireEvent(document, new Event("visibilitychange"));
      await settle();
    };
    /** The phone has synced: one more attempt at es_a1_2 (EMPTY), the first at es_a1_1 (FULL). */
    const phoneSynced = () => {
      stored["/api/progress"] = { es: {
        es_a1_1: { attempts: 1, correct: 1, best_streak: 1 },
        es_a1_2: { attempts: 5, correct: 4, best_streak: 2 },
      } };
      stored["/api/xp"] = { es: 30 };
    };

    it("shows what the phone has synced meanwhile", async () => {
      await openHome();
      click("Spanish");
      expect(card(EMPTY).getByText("4 tries · 75% correct")).toBeInTheDocument();
      expect(screen.getByText("0/100 xp")).toBeInTheDocument();
      phoneSynced();
      await comeBack();
      expect(card(EMPTY).getByText("5 tries · 80% correct")).toBeInTheDocument();
      expect(card(FULL).getByText("1 tries · 100% correct")).toBeInTheDocument();
      expect(screen.getByText("30/100 xp")).toBeInTheDocument();
    });

    it("keeps everything on screen while the server is stopped, and says so", async () => {
      phoneSynced();
      await openHome();
      const before = body();
      expect(before).toMatch(/2\/\d+ topics started/);
      stopped = true;
      await comeBack();
      expect(screen.getByText(/Cannot reach the backend/)).toBeInTheDocument();
      expect(body()).toBe(before.replace(/(?=Grammar AcademyAI-powered)/, "⚠ Cannot reach the backend. Start it with ./run.sh"));
      stopped = false;
      await comeBack();
      expect(body()).toBe(before);
    });

    it("takes over what could be read when a request fails", async () => {
      phoneSynced();
      await openHome();
      click("Spanish");
      stored["/api/progress"] = { es: { es_a1_2: { attempts: 6, correct: 6, best_streak: 2 } } };
      failing = ["/api/xp"];
      await comeBack();
      expect(card(EMPTY).getByText("6 tries · 100% correct")).toBeInTheDocument();
      expect(screen.getByText("30/100 xp")).toBeInTheDocument();
    });

    it("starts from the stored settings once they can be read", async () => {
      stopped = true;
      await openHome();
      stopped = false;
      stored["/api/settings"] = { perSession: 7 };
      await comeBack();
      await openSettings();
      expect(screen.getByRole("slider")).toHaveValue("7");
    });

    it("leaves the settings alone, whether saved or being changed", async () => {
      stored["/api/settings"] = { perSession: 5, nativeLang: "de" };
      await openHome();
      await openSettings();
      slide(7);
      const before = body();
      stored["/api/settings"] = { perSession: 20, nativeLang: "fr" };     // saved in another tab
      await comeBack();
      expect(screen.getByRole("slider")).toHaveValue("7");
      expect(body()).toBe(before);
      click("Cancel");
      await openSettings();
      expect(screen.getByRole("slider")).toHaveValue("5");
    });

    it("does not disturb a session", async () => {
      stored["/api/settings"] = { perSession: 3 };
      await openSession();
      await waitFor(() => expect(screen.getByPlaceholderText(/Type the missing word/)).toHaveFocus());
      fireEvent.change(document.activeElement, { target: { value: "respu" } });
      const [before, asked] = [body(), urls().filter(url => url === "/api/exercise").length];
      phoneSynced();
      stored["/api/settings"] = { perSession: 1 };
      for (const down of [false, true]) {
        stopped = down;
        await comeBack();
        expect(body()).toBe(before);
        expect(screen.getByPlaceholderText(/Type the missing word/)).toHaveValue("respu");
        expect(screen.getByPlaceholderText(/Type the missing word/)).toHaveFocus();
      }
      expect(urls().filter(url => url === "/api/exercise")).toHaveLength(asked);
    });

    // Either way the totals first read are those without the result just given.
    it.each([
      ["given while the totals are being read", ["GET /api/progress", "GET /api/xp"], () => [comeBack, answer]],
      ["still being saved", ["POST /api/progress"], () => [answer, comeBack]],
    ])("does not lose a result %s", async (_, waiting, steps) => {
      await openSession();
      const reply = deferred();
      for (const request of waiting) held[request] = reply.promise;
      for (const step of steps()) await step();
      await settle();
      phoneSynced();        // the Mac's totals once it has stored this first attempt at FULL
      held = {};
      reply.resolve();
      await settle();
      click("✕ End");
      click("← Topics");
      expect(card(FULL).getByText("1 tries · 100% correct")).toBeInTheDocument();
      expect(card(EMPTY).getByText("5 tries · 80% correct")).toBeInTheDocument();
      expect(screen.getByText("30/100 xp")).toBeInTheDocument();
    });
  });
});
