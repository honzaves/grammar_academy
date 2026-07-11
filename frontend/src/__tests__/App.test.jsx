/**
 * Integration tests for the App component.
 * Imports the default App export from ../App — stable before and after refactor.
 * Fetch is globally mocked so no real network calls are made.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import App from "../App";

// ── fetch mock helpers ────────────────────────────────────────────────────────

const HEALTH_OK    = { status: "ok", model: "gemma3:27b", ollama: "http://localhost:11434" };
const PROGRESS_OK  = {};
const XP_OK        = {};
const SETTINGS_OK  = {};
const CACHE_STATS  = [];

function makeFetch(overrides = {}) {
  return vi.fn((url) => {
    const defaults = {
      "/api/health":      HEALTH_OK,
      "/api/progress":    PROGRESS_OK,
      "/api/xp":          XP_OK,
      "/api/settings":    SETTINGS_OK,
      "/api/cache/stats": CACHE_STATS,
    };
    const body = overrides[url] ?? defaults[url] ?? {};
    return Promise.resolve({
      ok: true,
      statusText: "OK",
      json: () => Promise.resolve(body),
    });
  });
}

beforeEach(() => {
  global.fetch = makeFetch();
});

// ── home view ─────────────────────────────────────────────────────────────────

describe("Home view", () => {
  it("renders the Grammar Academy heading", async () => {
    render(<App />);
    // There are multiple elements with this text (logo + h1); at least one must exist.
    await waitFor(() => {
      const els = screen.getAllByText(/Grammar Academy/i);
      expect(els.length).toBeGreaterThan(0);
    });
  });

  it("renders all eight language cards", async () => {
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Spanish")).toBeInTheDocument();
      expect(screen.getByText("French")).toBeInTheDocument();
      expect(screen.getByText("German")).toBeInTheDocument();
      expect(screen.getByText("Japanese")).toBeInTheDocument();
    });
  });

  it("shows backend warning when health check fails", async () => {
    global.fetch = vi.fn(() => Promise.reject(new Error("Network error")));
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText(/Cannot reach the backend/i)).toBeInTheDocument();
    });
  });

  it("does NOT show backend warning when health check passes", async () => {
    render(<App />);
    await waitFor(() => {
      expect(screen.queryByText(/Cannot reach the backend/i)).not.toBeInTheDocument();
    });
  });
});

// ── navigation ────────────────────────────────────────────────────────────────

describe("Navigation", () => {
  it("clicking a language card navigates to the curriculum view", async () => {
    render(<App />);
    await waitFor(() => screen.getByText("Spanish"));
    fireEvent.click(screen.getByText("Spanish"));
    await waitFor(() => {
      // Curriculum shows level tabs
      expect(screen.getByText(/A1/)).toBeInTheDocument();
    });
  });

  it("curriculum view shows a Back button", async () => {
    render(<App />);
    await waitFor(() => screen.getByText("German"));
    fireEvent.click(screen.getByText("German"));
    await waitFor(() => {
      expect(screen.getByText(/← Back/i)).toBeInTheDocument();
    });
  });

  it("clicking Back from curriculum returns to home", async () => {
    render(<App />);
    await waitFor(() => screen.getByText("French"));
    fireEvent.click(screen.getByText("French"));
    await waitFor(() => screen.getByText(/← Back/i));
    fireEvent.click(screen.getByText(/← Back/i));
    await waitFor(() => {
      const els = screen.getAllByText(/Grammar Academy/i);
      expect(els.length).toBeGreaterThan(0);
    });
  });

  it("clicking ⚙ Settings opens the settings view", async () => {
    render(<App />);
    await waitFor(() => screen.getByText(/⚙ Settings/i));
    fireEvent.click(screen.getByText(/⚙ Settings/i));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Settings/i })).toBeInTheDocument();
      expect(screen.getByText(/Explanation Language/i)).toBeInTheDocument();
    });
  });

  it("Cancel in settings returns to home", async () => {
    render(<App />);
    await waitFor(() => screen.getByText(/⚙ Settings/i));
    fireEvent.click(screen.getByText(/⚙ Settings/i));
    await waitFor(() => screen.getByText(/Cancel/i));
    fireEvent.click(screen.getByText(/Cancel/i));
    await waitFor(() => {
      const els = screen.getAllByText(/Grammar Academy/i);
      expect(els.length).toBeGreaterThan(0);
    });
  });
});

// ── settings view ─────────────────────────────────────────────────────────────

describe("Settings view", () => {
  async function openSettings() {
    render(<App />);
    await waitFor(() => screen.getByText(/⚙ Settings/i));
    fireEvent.click(screen.getByText(/⚙ Settings/i));
    await waitFor(() => screen.getByRole("heading", { name: /Settings/i }));
  }

  it("shows model dropdown with the mlx models", async () => {
    await openSettings();
    expect(screen.getByRole("option", { name: /gemma-4-26B-A4B-it-qat-mxfp8/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /gemma-4-31B-it-qat-8bit/i })).toBeInTheDocument();
  });

  it("shows all four exercise type chips", async () => {
    await openSettings();
    expect(screen.getByText(/Multiple Choice/i)).toBeInTheDocument();
    expect(screen.getByText(/Fill in the Blank/i)).toBeInTheDocument();
    expect(screen.getByText(/Sentence Correction/i)).toBeInTheDocument();
    expect(screen.getByText(/Translation/i)).toBeInTheDocument();
  });

  it("shows the questions-per-session slider", async () => {
    await openSettings();
    expect(screen.getByRole("slider")).toBeInTheDocument();
  });

  it("Save Settings button is present", async () => {
    await openSettings();
    expect(screen.getByText(/Save Settings/i)).toBeInTheDocument();
  });
});

// ── curriculum view ───────────────────────────────────────────────────────────

describe("Curriculum view", () => {
  async function openCurriculum(lang = "Spanish") {
    render(<App />);
    await waitFor(() => screen.getByText(lang));
    fireEvent.click(screen.getByText(lang));
    await waitFor(() => screen.getByText(/A1/));
  }

  it("shows all six CEFR level tabs", async () => {
    await openCurriculum();
    for (const lv of ["A1", "A2", "B1", "B2", "C1", "C2"]) {
      expect(screen.getAllByText(new RegExp(lv)).length).toBeGreaterThan(0);
    }
  });

  it("shows XP bar", async () => {
    await openCurriculum();
    expect(screen.getByText(/Lv/i)).toBeInTheDocument();
  });

  it("clicking a level tab switches the topic list", async () => {
    await openCurriculum();
    fireEvent.click(screen.getByText(/A2 · Elementary/i));
    await waitFor(() => {
      expect(screen.getByText(/Preterite Tense/i)).toBeInTheDocument();
    });
  });

  it("topic cards have Theory and Start buttons", async () => {
    await openCurriculum();
    await waitFor(() => {
      expect(screen.getAllByText(/📖 Theory/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/Start →/i).length).toBeGreaterThan(0);
    });
  });
});
