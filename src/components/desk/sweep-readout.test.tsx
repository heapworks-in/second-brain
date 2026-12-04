// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import type { SweepResult } from "@/domain/desk/sweep";
import { SweepReadout } from "./sweep-readout";

function sweep(over: Partial<SweepResult> = {}): SweepResult {
  return {
    opened: 0,
    expired: 0,
    returned: 0,
    refreshed: 6,
    openedByKind: {},
    forgotten: 0,
    drafted: 0,
    ms: 9,
    briefing: false,
    probes: [
      { kind: "task_overdue", found: 2, ms: 1 },
      { kind: "capture_unfiled", found: 0, ms: 0 },
      { kind: "meeting_unprepared", found: 0, ms: 3 },
    ],
    ...over,
  };
}

afterEach(cleanup);

describe("SweepReadout", () => {
  /** The whole point of the panel: a sweep that found nothing has to be distinguishable from a
   *  sweep that did not look, which is what the button said before -- nothing at all. */
  it("accounts for every source, the quiet ones included", () => {
    render(<SweepReadout sweep={sweep()} onDismiss={() => {}} />);
    expect(screen.getByText(/3 sources · 9 ms/)).toBeTruthy();
    expect(screen.getByText("tasks past their due date")).toBeTruthy();
    expect(screen.getByText(/2 sources looked and saw nothing/)).toBeTruthy();
  });

  it("says which source the new cards came from, not just how many there were", () => {
    render(<SweepReadout sweep={sweep({ opened: 2, openedByKind: { task_overdue: 2 } })} onDismiss={() => {}} />);
    expect(screen.getByText("2 new")).toBeTruthy();
  });

  /** A generator that threw contributed a zero to the totals. Showing that zero as a finding
   *  would be the one actively misleading thing this panel could do. */
  it("marks a source that fell over rather than showing it as having found nothing", () => {
    render(
      <SweepReadout
        sweep={sweep({ probes: [{ kind: "task_overdue", found: 0, ms: 1, error: "no such column" }] })}
        onDismiss={() => {}}
      />,
    );
    expect(screen.getByText(/this one failed: no such column/)).toBeTruthy();
    expect(screen.queryByText(/looked and saw nothing/)).toBeNull();
  });

  it("shows the context lookup while it is still running, because that part is genuinely slow", () => {
    const { rerender } = render(<SweepReadout sweep={sweep()} onDismiss={() => {}} />);
    expect(screen.queryByText(/Reading your notes/)).toBeNull();
    rerender(<SweepReadout sweep={sweep({ opened: 3, briefing: true })} onDismiss={() => {}} />);
    expect(screen.getByText(/Reading your notes for the 3 new cards/)).toBeTruthy();
  });

  it("can be put away", () => {
    const onDismiss = vi.fn();
    render(<SweepReadout sweep={sweep()} onDismiss={onDismiss} />);
    screen.getByLabelText("Hide this").click();
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
