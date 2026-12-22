"""
The whole phone flow in a real browser: download the copy, practise with the Mac gone, sync,
lose the Mac's answer, sync again.

    uv run --no-project --with playwright python tools/phone_check.py

Needs Google Chrome and backend/venv. It runs its own server on a free port with a temporary
database, so it never touches backend/course.db. One thing it shares with a running app: if
frontend/dist is missing or stale, serve.py rebuilds it, and a running app serves that folder.
No model can be loaded: the server is given an empty model cache and is not allowed to
download. Screenshots stay in the folder it prints; its other temporary files are deleted.
Exit status: 0 all passed, 1 a check failed, 130 interrupted.
"""
import json
import os
import shutil
import signal
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request
from contextlib import suppress
from pathlib import Path

from playwright.sync_api import TimeoutError as BrowserTimeout, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
PYTHON = BACKEND / "venv" / "bin" / "python"

FIRST_START = 300       # seconds; serve.py may have to install and build the UI
RESTART = 30            # seconds
STEP = 15_000           # ms, for everything in the browser

WIDTHS = (390, 375)
HEIGHT = 844
MODEL_LOADING = "[mlx] loading model"                       # logged by mlx_client.py
BACKEND_READY = "[startup] LLM_BACKEND=mlx"                 # logged by main.py
SYNC = "**/api/offline/sync"

# The line on home and settings once everything is downloaded and sent.
SYNCED = r"4 exercises, 1 lesson · synced \d{1,2} [A-Z][a-z]{2}"
WAITING = SYNCED + " · 4 results waiting"
UNSENT = WAITING + " · Mac not reachable"

# question → (type, options, stored answer, explanation)
EXERCISES = {
    "___ casa de mis abuelos está muy cerca del río.": (
        "multiple_choice", ["A) La", "B) El", "C) Los", "D) Un"], "A",
        "Casa is feminine, so it takes la."),
    "___ problema es muy difícil de resolver.": (
        "fill_blank", [], "El", "Problema is masculine although it ends in -a."),
    "Correct the sentence: La mapa está en la mesa de la cocina.": (
        "correction", [], "El mapa está en la mesa de la cocina.", "Mapa is masculine."),
    "Translate into Spanish: I would like a glass of cold water, please.": (
        "translation", [], "Quisiera un vaso de agua fría, por favor.",
        "Agua is feminine, so the adjective is fría."),
}

LESSON = {
    "summary": "Spanish articles agree with the noun in gender and number.",
    "sections": [{
        "title": "Definite and indefinite",
        "body": "Use el, la, los and las for something known, and un, una, unos and unas for "
                "something new. The prepositions a and de join with el to make al and del.",
        "bullets": ["el libro, la mesa, los libros, las mesas",
                    "Voy al supermercado. Vengo del aeropuerto internacional."],
    }],
    "examples": [{"target": "El agua está fría.", "translation": "The water is cold.",
                  "note": "Agua is feminine but takes el, because it starts with a stressed a."}],
    "mistakes": [{"wrong": "la problema", "right": "el problema",
                  "why": "Many words ending in -ma come from Greek and are masculine."}],
}

# What sticks out of a screen `width` pixels wide. The page's own width is not enough: the
# lesson is a fixed overlay that scrolls by itself, and mobile emulation widens innerWidth.
TOO_WIDE = """width => {
  const bad = [];
  const page = document.documentElement.scrollWidth;
  if (page > width) bad.push(`the page is ${page} px wide`);
  for (const el of document.querySelectorAll("body *")) {
    const box = el.getBoundingClientRect();
    const name = `${el.tagName.toLowerCase()} "${(el.innerText || "").slice(0, 40)}"`;
    if (box.width && (box.right > width + 0.5 || box.left < -0.5))
      bad.push(`${name} spans ${Math.round(box.left)}..${Math.round(box.right)}`);
    const scrolls = ["auto", "scroll"].includes(getComputedStyle(el).overflowX)
      && !["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
    if (scrolls && el.scrollWidth > el.clientWidth)
      bad.push(`${name} scrolls sideways: ${el.scrollWidth} px in ${el.clientWidth} px`);
  }
  return bad.slice(0, 5);
}"""


class CheckFailed(Exception):
    pass


def require(condition, seen):
    if not condition:
        raise CheckFailed(seen)


# ── The server ────────────────────────────────────────────────────────────────

def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class Server:
    """backend/serve.py on a temporary database. Both runs append to one log."""

    def __init__(self, work):
        self.db = work / "course.db"
        self.log = work / "server.log"
        self.port = free_port()
        self.url = f"http://127.0.0.1:{self.port}"
        self.process = None
        inherited = {k: v for k, v in os.environ.items()
                     if k not in ("UI_DIST", "POOL_TARGET", "MLX_IDLE_UNLOAD")}
        self.env = {
            **inherited,
            "DB_PATH": str(self.db), "PORT": str(self.port), "PYTHONDONTWRITEBYTECODE": "1",
            # So that nothing can load a model, whatever goes wrong.
            "LLM_BACKEND": "mlx", "HF_HUB_OFFLINE": "1",
            "HF_HOME": str(work / "no-models"), "HF_HUB_CACHE": str(work / "no-models"),
            "MLX_MODEL": "phone-check/no-such-model",
        }

    def answers(self):
        try:
            with urllib.request.urlopen(f"{self.url}/api/health", timeout=2):
                return True
        except OSError:
            return False

    def start(self, limit):
        with self.log.open("a") as log:
            # A group of its own, so that stop() also ends an npm build.
            self.process = subprocess.Popen(
                [str(PYTHON), str(BACKEND / "serve.py"), "--no-browser"], env=self.env,
                stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        deadline = time.monotonic() + limit
        while not self.answers():
            require(self.process.poll() is None,
                    f"the server ended with status {self.process.returncode}")
            require(time.monotonic() < deadline, f"no answer from the server in {limit} s")
            time.sleep(0.2)

    def stop(self):
        if self.process is None or self.process.poll() is not None:
            return
        with suppress(ProcessLookupError):
            os.killpg(self.process.pid, signal.SIGTERM)
        try:
            self.process.wait(10)
        except subprocess.TimeoutExpired:
            with suppress(ProcessLookupError):
                os.killpg(self.process.pid, signal.SIGKILL)
            self.process.wait(10)

    def get(self, path):
        with urllib.request.urlopen(self.url + path, timeout=10) as response:
            return json.load(response)

    def rows(self, sql):
        conn = sqlite3.connect(self.db)
        try:
            return conn.execute(sql).fetchall()
        finally:
            conn.close()


def seed(server):
    subprocess.run([str(PYTHON), "-c", "from database import init_db; init_db()"],
                   cwd=BACKEND, env=server.env, check=True, timeout=60)
    conn = sqlite3.connect(server.db)
    with conn:
        for question, (kind, options, answer, explanation) in EXERCISES.items():
            conn.execute(
                """INSERT INTO exercises (lang, level, topic_id, type, question, options,
                       correct_answer, explanation) VALUES ('es','A1','es_a1_1',?,?,?,?,?)""",
                (kind, question, json.dumps(options), answer, explanation))
        conn.execute("INSERT INTO theory (lang, topic_id, content) VALUES ('es','es_a1_1',?)",
                     (json.dumps(LESSON),))
    conn.close()


# ── The browser ───────────────────────────────────────────────────────────────

def wait_line(page, pattern):
    """Wait for a line on screen that is `pattern` as a whole."""
    try:
        page.wait_for_function(
            "p => document.body.innerText.split('\\n').some(l => new RegExp(`^(?:${p})$`).test(l.trim()))",
            arg=pattern, timeout=STEP)
    except BrowserTimeout:
        raise CheckFailed(f"no line on screen read /{pattern}/ within {STEP // 1000} s") from None


def wait_for_worker(page):
    """Wait until the service worker is active, which means all the app's files are stored.

    The predicate must not return a promise: wait_for_function takes one for true without
    awaiting it. So each poll asks, and reads the answer to an earlier one.
    """
    try:
        page.wait_for_function("""() => {
          navigator.serviceWorker.getRegistration()
            .then(r => window.workerState = r?.active?.state);
          return window.workerState === "activated";
        }""", polling=100, timeout=STEP)
    except BrowserTimeout:
        raise CheckFailed(f"no active service worker within {STEP // 1000} s") from None


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def next_question(page, asked):
    """Wait for a question not asked yet, and return it."""
    handle = page.wait_for_function(
        "questions => questions.find(q => document.body.innerText.includes(q))",
        arg=[q for q in EXERCISES if q not in asked], timeout=STEP)
    return handle.json_value()


def answer(page, question):
    kind, options, correct, _ = EXERCISES[question]
    if kind == "multiple_choice":
        button(page, next(o for o in options if o.startswith(correct))).click()
        button(page, "Check Answer →").click()
    else:
        page.locator(".card input, .card textarea").fill(correct)
        if kind == "fill_blank":
            button(page, "Check Answer →").click()
        else:
            button(page, "Reveal Answer →").click()
            button(page, "✓ Yes").click()


def open_topics(page):
    page.locator(".card", has_text="Spanish").click()
    wait_line(page, "4 exercises")


def topic_card(page):
    return page.locator(".card", has_text="Subject Pronouns & Tú / Usted")


def mac_totals(server):
    """What the Mac has stored of the practice."""
    topic = server.get("/api/progress").get("es", {}).get("es_a1_1", {})
    return {
        "attempts": topic.get("attempts", 0), "correct": topic.get("correct", 0),
        "best_streak": topic.get("best_streak", 0), "xp": server.get("/api/xp").get("es", 0),
        "uses": server.rows("SELECT SUM(used_count) FROM exercises")[0][0],
        "results": server.rows("SELECT COUNT(*) FROM applied_results")[0][0],
    }


# Four right answers in a row: 10 + 15 + 20 + 25 XP.
PRACTISED = {"attempts": 4, "correct": 4, "best_streak": 4, "xp": 70, "uses": 4, "results": 4}


# ── The checks ────────────────────────────────────────────────────────────────

def check_download(page, server, shots):
    page.goto(f"{server.url}/?phone=1&sw=1")
    wait_line(page, SYNCED)
    wait_for_worker(page)
    return 'home says "4 exercises, 1 lesson"; the worker is active'


def check_offline_session(page, server, shots):
    server.stop()
    require(not server.answers(), "the server still answers after it was stopped")
    response = page.reload()
    require(response.from_service_worker, "the reload was not answered by the service worker")
    open_topics(page)
    topic_card(page).get_by_role("button", name="Start →").click()
    asked = []
    for _ in EXERCISES:
        asked.append(next_question(page, asked))
        answer(page, asked[-1])
        button(page, "Next Question →").click()
    wait_line(page, "Accuracy")
    wait_line(page, "4/4")
    wait_line(page, r"\+70")
    return "with the server off the app opened, and 4 questions led to the results (4/4, +70 XP)"


def check_waiting(page, server, shots):
    button(page, "Home").click()
    wait_line(page, UNSENT)
    return 'home says "4 results waiting"'


def check_dropped_reply(page, server, shots):
    dropped, errors = [], []

    def drop(route):
        try:
            sent = len(route.request.post_data_json["results"])
            reply = route.fetch(timeout=STEP)      # the Mac gets it, and applies it
            dropped.append((sent, reply.status, len(reply.json()["applied"])))
        except Exception as e:
            errors.append(repr(e))
        route.abort()                              # ... but the phone never hears

    page.route(SYNC, drop)
    server.start(RESTART)
    page.reload()                                  # the app syncs as it starts
    wait_line(page, UNSENT)                        # after a reload, only a failed sync says so
    require(not errors, f"the reply could not be fetched: {errors}")
    require(dropped and dropped[0] == (4, 200, 4),
            f"expected a dropped reply to 4 results, saw (sent, status, applied): {dropped}")
    totals = mac_totals(server)
    require(totals == PRACTISED, f"the Mac has {totals}, expected {PRACTISED}")
    return "the Mac applied 4 results, the reply was dropped, and they are still waiting"


def check_resend(page, server, shots):
    page.unroute(SYNC)
    button(page, "⚙ Settings").click()
    with page.expect_response(SYNC, timeout=STEP) as caught:
        button(page, "Sync now").click()
    sent = len(caught.value.request.post_data_json["results"])
    applied = len(caught.value.json()["applied"])
    require((sent, applied) == (4, 4), f"sent {sent} results and {applied} were confirmed, not 4")
    wait_line(page, SYNCED)                        # nothing waiting, Mac reachable
    totals = mac_totals(server)
    require(totals == PRACTISED, f"after sending again the Mac has {totals}, expected {PRACTISED}")

    # The second sync is the one the app makes as it starts. Not "Sync now" after it: a click
    # while that one is still finishing joins it and sends nothing.
    with page.expect_response(SYNC, timeout=STEP) as caught:
        page.reload()
    require(caught.value.ok, f"the second sync answered {caught.value.status}")
    wait_line(page, SYNCED)
    totals = mac_totals(server)
    require(totals == PRACTISED, f"after another reload the Mac has {totals}, expected {PRACTISED}")
    return '"Sync now" left nothing waiting; the Mac counts 4 attempts, also after a reload'


def look(page, shots, name, width):
    """Screenshot the current screen and check that nothing sticks out of it."""
    page.screenshot(path=str(shots / f"{name}-{width}.png"), animations="disabled")
    # wait_for_function only for its time limit; a list, also an empty one, ends the wait.
    bad = page.wait_for_function(TOO_WIDE, arg=width, timeout=STEP).json_value()
    require(not bad, f"{name} at {width} px: {'; '.join(bad)}")


def check_widths(page, server, shots):
    for width in WIDTHS:
        page.set_viewport_size({"width": width, "height": HEIGHT})
        page.goto(f"{server.url}/?phone=1&sw=1")
        wait_line(page, SYNCED)
        look(page, shots, "home", width)
        open_topics(page)
        look(page, shots, "curriculum", width)
        topic_card(page).get_by_role("button", name="📖 Theory").click()
        wait_line(page, LESSON["summary"])
        look(page, shots, "theory", width)
        button(page, "✕").click()
        # "Practice →" now that the topic has been practised
        topic_card(page).get_by_role("button", name="Practice →").click()
        asked = [next_question(page, [])]
        look(page, shots, "session", width)
        for _ in range(len(EXERCISES) - 1):        # every exercise type has its own layout
            button(page, "Skip").click()
            asked.append(next_question(page, asked))
            look(page, shots, f"session-{EXERCISES[asked[-1]][0]}", width)
        button(page, "⚙ Settings").click()
        wait_line(page, SYNCED)
        look(page, shots, "settings", width)
    return "home, curriculum, session, theory and settings fit 390 px and 375 px"


def check_no_model(page, server, shots):
    log = server.log.read_text(errors="replace")
    require(log.count(BACKEND_READY) == 2, "the log doesn't show two starts with the mlx backend")
    require(MODEL_LOADING in (BACKEND / "mlx_client.py").read_text(),
            f"mlx_client.py no longer logs {MODEL_LOADING!r}, so the log proves nothing")
    require(MODEL_LOADING not in log, "the server's log says a model was being loaded")
    counts = (server.rows("SELECT COUNT(*) FROM exercises")[0][0],
              server.rows("SELECT COUNT(*) FROM theory")[0][0])
    require(counts == (4, 1), f"the database holds (exercises, lessons) = {counts}, not (4, 1)")
    return "no model was loaded: nothing in the log, still 4 exercises and 1 lesson"


CHECKS = (
    ("the copy is downloaded", check_download),
    ("a session without the Mac", check_offline_session),
    ("results wait on the phone", check_waiting),
    ("a lost reply loses nothing", check_dropped_reply),
    ("sent again, counted once", check_resend),
    ("nothing is wider than the screen", check_widths),
    ("no model was loaded", check_no_model),
)


# ── Running ───────────────────────────────────────────────────────────────────

def print_log_tail(server):
    if server.log.is_file():
        print("End of the server's log:\n" + "\n".join(
            server.log.read_text(errors="replace").splitlines()[-15:]))


def run_checks(browser, server, shots):
    context = browser.new_context(viewport={"width": WIDTHS[0], "height": HEIGHT},
                                  device_scale_factor=2, is_mobile=True, has_touch=True)
    context.set_default_timeout(STEP)
    page = context.new_page()
    for number, (title, check) in enumerate(CHECKS, 1):
        try:
            print(f"ok {number}  {check(page, server, shots)}", flush=True)
        except Exception as e:
            print(f"FAILED check {number}, {title}: {e}", flush=True)
            with suppress(Exception):
                print("On screen:\n" + page.inner_text("body", timeout=2000)[:1500])
                page.screenshot(path=str(shots / f"failed-{number}.png"))
            print_log_tail(server)
            return 1
    print(f"All {len(CHECKS)} checks passed.")
    return 0


def interrupt(*_):
    raise KeyboardInterrupt


def main():
    # Playwright's Node driver would leave a cache in the temporary folder.
    os.environ["NODE_DISABLE_COMPILE_CACHE"] = "1"
    signal.signal(signal.SIGTERM, interrupt)
    signal.signal(signal.SIGHUP, interrupt)
    started = time.monotonic()
    shots = Path(tempfile.mkdtemp(prefix="phone-check-shots-"))
    print(f"Screenshots: {shots}", flush=True)
    try:
        with tempfile.TemporaryDirectory(prefix="phone-check-") as work:
            server = Server(Path(work))
            try:
                seed(server)
                server.start(FIRST_START)
                with sync_playwright() as playwright:
                    browser = playwright.chromium.launch(channel="chrome")
                    status = run_checks(browser, server, shots)
                    browser.close()
            except Exception as e:      # here, while the log still exists
                print(f"FAILED before the first check: {e}")
                print_log_tail(server)
                status = 1
            finally:
                server.stop()
    except KeyboardInterrupt:
        print("Interrupted.")
        status = 130
    except Exception as e:      # the server didn't stop, or a problem with the temporary folder
        print(f"FAILED outside the checks: {e}")
        status = 1
    print(f"{time.monotonic() - started:.0f} s")
    return status


if __name__ == "__main__":
    sys.exit(main())
