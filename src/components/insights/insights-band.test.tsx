// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { Insight } from "@/domain/insights";
import { InsightsBand } from "./insights-band";

afterEach(cleanup);

function insight(over: Partial<Insight> = {}): Insight {
  return { id: "x", severity: "notable", headline: "Something is true", detail: "And here is why it matters", ...over };
}

describe("InsightsBand", () => {
  it("says the fact and why it matters", () => {
    render(<InsightsBand insights={[insight()]} />);
    expect(screen.getByRole("heading", { name: /Something is true/ })).toBeTruthy();
    expect(screen.getByText("And here is why it matters")).toBeTruthy();
  });

  it("leads with how many things are not working", () => {
    render(<InsightsBand insights={[insight({ severity: "blocked" }), insight({ id: "y" })]} />);
    expect(screen.getByText(/1 not working/)).toBeTruthy();
  });

  it("links where there is somewhere to go, and does not invent one otherwise", () => {
    render(<InsightsBand insights={[insight({ href: "/settings", action: "Grant it" }), insight({ id: "y" })]} />);
    expect(screen.getByRole("link", { name: /Grant it/ }).getAttribute("href")).toBe("/settings");
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  /** It had a page, and an empty state saying everything was arriving. On the desk an empty band
   *  is the right answer and an extra paragraph above a queue of decisions is noise. */
  it("renders nothing at all when there is nothing to say", () => {
    const { container } = render(<InsightsBand insights={[]} />);
    expect(container.firstChild).toBeNull();
  });

  /* Six findings, each a card the width of the page, filled the first screen of the desk and
     put every decision below the fold. */
  it("stands three of them up and keeps the rest behind a line", () => {
    const many = [1, 2, 3, 4, 5].map((n) => insight({ id: `i${n}`, headline: `Finding ${n}` }));
    render(<InsightsBand insights={many} />);
    expect(screen.getByRole("heading", { name: /Finding 3/ })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Finding 4/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "2 more" }));
    expect(screen.getByRole("heading", { name: /Finding 5/ })).toBeTruthy();
  });

  it("holds nothing back when there is nothing to hold back", () => {
    render(<InsightsBand insights={[insight(), insight({ id: "y" })]} />);
    expect(screen.queryByRole("button", { name: /more/ })).toBeNull();
  });

  it("names the severity for a screen reader, which cannot see the colour", () => {
    render(<InsightsBand insights={[insight({ severity: "blocked" })]} />);
    expect(screen.getByRole("heading", { name: /Not working/ })).toBeTruthy();
  });
});

describe("a finding that points outside this app", () => {
  /** The complaint that found this: a line counting eleven Slack messages whose only link went to
   *  a settings page. There is no screen here that lists a message -- the message lives in Slack,
   *  and following its permalink in the page would navigate the app's own window. */
  it("hands an external href to macOS rather than following it", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      calls.push(String(JSON.parse(String(init.body)).url));
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    render(<InsightsBand insights={[insight({ href: "https://slack.com/archives/C1/p1794429455856259", action: "Open it" })]} />);
    expect(screen.queryByRole("link", { name: /Open it/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Open it/ }));
    await waitFor(() => expect(calls).toEqual(["https://slack.com/archives/C1/p1794429455856259"]));
    vi.unstubAllGlobals();
  });
});
