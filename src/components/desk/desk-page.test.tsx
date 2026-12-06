// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { DeskDTO, ProposalDTO } from "@/lib/dto";
import { DeskPage } from "./desk-page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row = (ref: number | null, title: string, where = "", waitedDays = 33) => ({ ref, title, where, waitedDays });

function card(over: Partial<ProposalDTO> = {}): ProposalDTO {
  return {
    id: 19,
    kind: "task_overdue",
    source: "task",
    title: "2 tasks in Atlas rollout are overdue",
    detail: "Oldest due 2026-11-01, 33 days ago. Nothing set aside for any of them today.",
    brief: null,
    rank: 0.75,
    createdAt: "2026-11-15T17:41:46.011Z",
    count: 2,
    origin: { label: "Atlas rollout", href: "/c/atlas-rollout" },
    destination: null,
    rows: [row(3, "Audit one week of meetings", "Atlas rollout"), row(4, "Decline half of those meetings", "Atlas rollout")],
    dismissRate: 0,
    ...over,
  };
}

function desk(over: Partial<DeskDTO> = {}): DeskDTO {
  return { proposals: [card()], open: 1, decidedToday: 0, ...over };
}

const empty: DeskDTO = { proposals: [], open: 0, decidedToday: 0 };

/** The press answers with the desk as it then stands, which is how the page advances. */
function stub(after: DeskDTO = empty, over: Record<string, unknown> = {}) {
  const calls: { url: string; method: string; body: Record<string, unknown> | null }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null });
      if (url === "/api/desk/apply") return Response.json({ applied: [{ id: 19, label: "Planned 2 for today" }], failed: [], desk: after, ...over });
      if (url === "/api/desk") return Response.json(after);
      if (method === "DELETE") return Response.json({ undone: true, desk: desk() });
      if (url.endsWith("/refresh")) return Response.json({ opened: 0, expired: 0, returned: 0, refreshed: 1, openedByKind: {}, forgotten: 0, drafted: 0, probes: [], ms: 3, briefing: false });
      return Response.json({ desk: after });
    }),
  );
  return calls;
}

describe("the desk as a sheet", () => {
  it("opens with the answer, as a sentence, and names every row it covers", () => {
    render(<DeskPage today="2026-12-06" initial={desk()} />);
    expect(screen.getByText("Plan the two overdue tasks in Atlas rollout for today.")).toBeTruthy();
    expect(screen.getByText("Audit one week of meetings")).toBeTruthy();
    expect(screen.getByText("Decline half of those meetings")).toBeTruthy();
    // A count on its own is not something anybody can agree to, so the card's own title -- which
    // is a count -- is not what the sheet leads with.
    expect(screen.queryByText("2 tasks in Atlas rollout are overdue")).toBeNull();
  });

  it("folds two cards in the same project into one sentence and one press", () => {
    render(<DeskPage today="2026-12-06" initial={desk({ proposals: [card(), card({ id: 20, rank: 0.7, rows: [row(9, "Create the three logs", "Atlas rollout")] })], open: 2 })} />);
    expect(screen.getByText("Plan the three overdue tasks in Atlas rollout for today.")).toBeTruthy();
    // Two cards, one answer, one decision to agree to -- which is the whole point of folding.
    expect(screen.getByRole("button", { name: "Apply one decision" })).toBeTruthy();
  });

  it("recounts the sentence and the press as rows are unticked", async () => {
    render(<DeskPage today="2026-12-06" initial={desk()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Decline half of those meetings" }));
    await waitFor(() => expect(screen.getByText("Plan the one overdue task in Atlas rollout for today.")).toBeTruthy());
    expect(screen.getByText("1 of 2 rows")).toBeTruthy();
  });

  it("sends only the rows still ticked, so a card can be split rather than taken whole", async () => {
    const calls = stub();
    render(<DeskPage today="2026-12-06" initial={desk()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Decline half of those meetings" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply one decision" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/desk/apply")).toBe(true));
    expect(calls.find((c) => c.url === "/api/desk/apply")!.body).toEqual({ accept: [{ id: 19, only: [3] }] });
  });

  /* The complaint that found this: with five answers on the sheet, agreeing with one of them
     meant unticking every row of the other four first. */
  describe("one answer on its own", () => {
    const two = desk({
      proposals: [
        card(),
        card({ id: 20, kind: "capture_unfiled", rank: 0.1, destination: "Atlas rollout", detail: "Captured 11 days ago.", rows: [row(null, "Interview loop.md", "", 11)] }),
      ],
      open: 2,
    });

    it("carries its own button, saying what accepting it does", () => {
      render(<DeskPage today="2026-12-06" initial={two} />);
      expect(screen.getByRole("button", { name: "Plan all 2 for today" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "File it" })).toBeTruthy();
    });

    it("sends that answer alone and leaves the rest of the sheet standing", async () => {
      const calls = stub(desk({ proposals: [card()], open: 1 }));
      render(<DeskPage today="2026-12-06" initial={two} />);
      fireEvent.click(screen.getByRole("button", { name: "File it" }));
      await waitFor(() => expect(calls.some((c) => c.url === "/api/desk/apply")).toBe(true));
      expect(calls.find((c) => c.url === "/api/desk/apply")!.body).toEqual({ accept: [{ id: 20 }] });
      // The overdue answer was never in that press and is still there to be answered.
      expect(screen.getByText("Plan the two overdue tasks in Atlas rollout for today.")).toBeTruthy();
    });

    it("keeps the rows you had unticked elsewhere, rather than reticking them behind you", async () => {
      stub(two);
      render(<DeskPage today="2026-12-06" initial={two} />);
      fireEvent.click(screen.getByRole("checkbox", { name: "Decline half of those meetings" }));
      fireEvent.click(screen.getByRole("button", { name: "File it" }));
      // Cleared, this would read "3 of 3": the unticked row would have come back on its own.
      await waitFor(() => expect(screen.getByText("2 of 3 rows")).toBeTruthy());
    });

    it("has nothing to send once its own rows are all unticked", async () => {
      render(<DeskPage today="2026-12-06" initial={two} />);
      fireEvent.click(screen.getByRole("checkbox", { name: "File the one loose capture into Atlas rollout." }));
      await waitFor(() => expect(screen.getByRole("button", { name: "File it" }).hasAttribute("disabled")).toBe(true));
    });
  });

  it("takes a whole answer out of the press without answering it", async () => {
    render(<DeskPage today="2026-12-06" initial={desk()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Plan the two overdue tasks in Atlas rollout for today." }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Nothing ticked" })).toBeTruthy());
    // Unticked is deferred, not refused: the rows are still on the sheet.
    expect(screen.getByText("Audit one week of meetings")).toBeTruthy();
  });

  it("offers to take the whole press back rather than asking first", async () => {
    stub();
    render(<DeskPage today="2026-12-06" initial={desk()} />);
    fireEvent.click(screen.getByRole("button", { name: "Apply one decision" }));
    await waitFor(() => expect(screen.getByText(/The desk is clear/)).toBeTruthy());
    expect(screen.getByRole("button", { name: "Undo all of it" })).toBeTruthy();
  });

  it("says so rather than going blank when the press partly fails", async () => {
    stub(desk(), { applied: [], failed: [{ id: 19, error: "That capture is no longer there" }] });
    render(<DeskPage today="2026-12-06" initial={desk()} />);
    fireEvent.click(screen.getByRole("button", { name: "Apply one decision" }));
    await waitFor(() => expect(screen.getByText(/That capture is no longer there/)).toBeTruthy());
  });

  it("keeps a way to refuse a kind, which is the only thing the ranker learns from", async () => {
    const calls = stub(empty);
    render(<DeskPage today="2026-12-06" initial={desk()} />);
    fireEvent.click(screen.getByRole("button", { name: "Never ask again" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/desk/19")).toBe(true));
    expect(calls.find((c) => c.url === "/api/desk/19")!.body).toEqual({ decision: "dismiss" });
  });

  it("admits to a kind that keeps being refused, so its place on the sheet is legible", () => {
    render(<DeskPage today="2026-12-06" initial={desk({ proposals: [card({ dismissRate: 0.8 })] })} />);
    expect(screen.getByText("You refuse about 80% of these.")).toBeTruthy();
  });

  describe("the one answer nothing here can draft", () => {
    const prediction = desk({
      proposals: [
        card({
          id: 23,
          kind: "prediction_due",
          title: "The staging queue will still be backed up by 2026-11-30",
          detail: "Due 4 days ago.",
          rows: [row(null, "The staging queue will still be backed up by 2026-11-30", "", 4)],
        }),
      ],
    });

    it("asks instead of drafting, with no tick and nothing in the press", () => {
      render(<DeskPage today="2026-12-06" initial={prediction} />);
      expect(screen.getByText("The staging queue will still be backed up by 2026-11-30")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Resolve it" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Nothing ticked" })).toBeTruthy();
    });
  });

  describe("the keyboard, which is what one-at-a-time was really protecting", () => {
    it("unticks the focused row with space and presses with Enter", async () => {
      const calls = stub();
      render(<DeskPage today="2026-12-06" initial={desk()} />);
      fireEvent.keyDown(window, { key: " " });
      await waitFor(() => expect(screen.getByText("Plan the one overdue task in Atlas rollout for today.")).toBeTruthy());
      fireEvent.keyDown(window, { key: "Enter" });
      await waitFor(() => expect(calls.some((c) => c.url === "/api/desk/apply")).toBe(true));
      expect(calls.find((c) => c.url === "/api/desk/apply")!.body).toEqual({ accept: [{ id: 19, only: [4] }] });
    });

    it("moves with j and k", async () => {
      stub();
      render(<DeskPage today="2026-12-06" initial={desk()} />);
      fireEvent.keyDown(window, { key: "j" });
      fireEvent.keyDown(window, { key: " " });
      await waitFor(() => expect(screen.getByText("Plan the one overdue task in Atlas rollout for today.")).toBeTruthy());
      expect(screen.getByText("Decline half of those meetings").className).toContain("line-through");
    });

    it("stays out of the way of anything being typed into", () => {
      render(<DeskPage today="2026-12-06" initial={desk()} />);
      const input = document.createElement("input");
      document.body.appendChild(input);
      fireEvent.keyDown(input, { key: " " });
      expect(screen.getByText("Plan the two overdue tasks in Atlas rollout for today.")).toBeTruthy();
    });
  });

  it("names what a row is about and links to it", () => {
    render(<DeskPage today="2026-12-06" initial={desk()} />);
    expect(screen.getByRole("link", { name: /Atlas rollout/ }).getAttribute("href")).toBe("/c/atlas-rollout");
  });

  it("hands an outside origin to the system instead of following it in the window", async () => {
    const calls = stub();
    render(<DeskPage today="2026-12-06" initial={desk({ proposals: [card({ origin: { label: "#platform", href: "https://slack.com/archives/C1/p1794429455856259" } })] })} />);
    fireEvent.click(screen.getByRole("button", { name: /platform/ }));
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/open"))).toBe(true));
  });

  /* The whole argument for the knowledge base: the note you already wrote shows up beside the
   * thing that needed it, rather than waiting in a search box you have to remember to visit. */
  it("shows what the knowledge base already holds, and links to it", () => {
    render(<DeskPage today="2026-12-06" initial={desk({ proposals: [card({ brief: { itemId: 42, title: "Migration plan", excerpt: "We froze schema changes until the audit finishes." } })] })} />);
    expect(screen.getByText("Migration plan")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Migration plan/ }).getAttribute("href")).toBe("/items/42");
  });

  describe("an empty desk", () => {
    it("is one line when there was nothing to do", () => {
      render(<DeskPage today="2026-12-06" initial={empty} />);
      expect(screen.getByRole("heading", { name: "The desk is clear." })).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Apply/ })).toBeNull();
    });

    it("says what the press was worth once it has been cleared", async () => {
      stub();
      render(<DeskPage today="2026-12-06" initial={desk()} />);
      fireEvent.click(screen.getByRole("button", { name: "Apply one decision" }));
      await waitFor(() => expect(screen.getByRole("heading", { name: /Applied one\. The desk is clear\./ })).toBeTruthy());
      expect(screen.getByText(/2 rows went through in one press/)).toBeTruthy();
    });
  });
});

describe("the noticed band", () => {
  /** The desk and the insights page were two destinations, and the numbers said neither was
   *  visited: seven decisions open since the day they appeared, five findings never read -- one of
   *  which was that the seven had never been answered. */
  it("shows what was noticed above the decisions, with no buttons on it", () => {
    render(
      <DeskPage today="2026-12-06"
        initial={empty}
        insights={[{ id: "i", severity: "blocked", headline: "The calendar holds no meetings", detail: "So none is ever prepared." }]}
      />,
    );
    expect(screen.getByRole("heading", { name: /The calendar holds no meetings/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Yes/ })).toBeNull();
  });
});
