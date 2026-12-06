// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { PlanReview } from "@/domain/plan";
import { PlanReviewBand } from "./plan-review";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const TODAY = "2026-12-06";

function review(over: Partial<PlanReview> = {}): PlanReview {
  return {
    date: "2026-12-05",
    tasks: [
      { id: 3, title: "Audit one week of calendar", where: "Principal Engineer Plan", done: false },
      { id: 4, title: "Decline half of those meetings", where: "Principal Engineer Plan", done: false },
    ],
    ...over,
  };
}

function stub(body: Record<string, unknown> = { completed: [], review: null }) {
  const calls: { url: string; method: string; body: Record<string, unknown> | null }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null });
      return Response.json(body);
    }),
  );
  return calls;
}

describe("the day you planned, looked back on", () => {
  it("names the day and nothing is ticked to begin with", () => {
    render(<PlanReviewBand initial={review()} today={TODAY} />);
    expect(screen.getByRole("heading", { name: /Yesterday you planned two things/ })).toBeTruthy();
    expect(screen.getAllByRole("checkbox").every((box) => !(box as HTMLInputElement).checked)).toBe(true);
  });

  it("says the weekday for a day earlier in the week", () => {
    render(<PlanReviewBand initial={review({ date: "2026-12-02" })} today={TODAY} />);
    expect(screen.getByRole("heading", { name: /On Wednesday you planned/ })).toBeTruthy();
  });

  /* The whole reason for the band: this is the only write in the app that ever closes a task. */
  it("sends what was ticked", async () => {
    const calls = stub();
    render(<PlanReviewBand initial={review()} today={TODAY} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Audit one week of calendar" }));
    fireEvent.click(screen.getByRole("button", { name: "one of two got done" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/plan/review")).toBe(true));
    expect(calls[0]!.body).toEqual({ date: "2026-12-05", done: [3] });
  });

  /* A day where nothing happened is a fact about the day. The button says it out loud rather
     than leaving an empty press that reads as having failed. */
  it("offers none of it as a first-class answer", async () => {
    const calls = stub();
    render(<PlanReviewBand initial={review()} today={TODAY} />);
    fireEvent.click(screen.getByRole("button", { name: "None of it happened" }));
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]!.body).toEqual({ date: "2026-12-05", done: [] });
    await waitFor(() => expect(screen.getByText("Noted: none of it happened.")).toBeTruthy());
  });

  it("offers to take a mis-tick back", async () => {
    const calls = stub({ completed: [3], review: null });
    render(<PlanReviewBand initial={review()} today={TODAY} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Audit one week of calendar" }));
    fireEvent.click(screen.getByRole("button", { name: "one of two got done" }));
    await waitFor(() => expect(screen.getByText("Marked one done.")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    expect(calls.find((c) => c.method === "DELETE")!.body).toEqual({ date: "2026-12-05", completed: [3] });
  });

  it("goes straight on to the day before when there is one", async () => {
    stub({ completed: [], review: review({ date: "2026-12-04", tasks: [{ id: 9, title: "Block 90 minutes", where: null, done: false }] }) });
    render(<PlanReviewBand initial={review()} today={TODAY} />);
    fireEvent.click(screen.getByRole("button", { name: "None of it happened" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: /On Friday you planned one thing/ })).toBeTruthy());
  });

  /* Closing two tasks makes "six overdue" below it untrue on the spot. */
  it("tells the desk to re-read, because the counts under it have just changed", async () => {
    stub({ completed: [3], review: null });
    const reread = vi.fn();
    render(<PlanReviewBand initial={review()} today={TODAY} onAnswered={reread} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Audit one week of calendar" }));
    fireEvent.click(screen.getByRole("button", { name: "one of two got done" }));
    await waitFor(() => expect(reread).toHaveBeenCalled());
  });

  it("renders nothing when no day is waiting", () => {
    const { container } = render(<PlanReviewBand initial={null} today={TODAY} />);
    expect(container.firstChild).toBeNull();
  });

  it("can be put off without answering", () => {
    render(<PlanReviewBand initial={review()} today={TODAY} />);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("heading", { name: /you planned/ })).toBeNull();
  });
});
