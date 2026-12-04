import { describe, it, expect } from "vitest";
import { PRIMARY_LABELS, dismissNote } from "./answers";

describe("what the answers say", () => {
  /** A label that said "Plan it for today" while planning seven things would break the one
   *  promise the desk makes: the press does exactly what it says. */
  it("agrees with the number it is about to act on", () => {
    expect(PRIMARY_LABELS.task_overdue(1)).toBe("Plan it for today");
    expect(PRIMARY_LABELS.task_overdue(7)).toBe("Plan all 7 for today");
  });

  it("names the consequence rather than the mechanism, for every kind", () => {
    for (const label of Object.values(PRIMARY_LABELS)) {
      expect(label(1).toLowerCase()).not.toContain("accept");
    }
  });

  describe("the refusal note", () => {
    it("says nothing about a kind that is usually accepted", () => {
      expect(dismissNote(0)).toBeNull();
      expect(dismissNote(0.33)).toBeNull();
    });

    it("admits to a kind that keeps being refused, so its place in the list is legible", () => {
      expect(dismissNote(0.5)).toBe("You refuse about 50% of these.");
    });

    it("says it plainly when every one has been refused", () => {
      expect(dismissNote(1)).toBe("You have refused every one of these so far.");
    });
  });
});
