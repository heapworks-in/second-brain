// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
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

  it("names the severity for a screen reader, which cannot see the colour", () => {
    render(<InsightsBand insights={[insight({ severity: "blocked" })]} />);
    expect(screen.getByRole("heading", { name: /Not working/ })).toBeTruthy();
  });
});
