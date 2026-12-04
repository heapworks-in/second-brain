import { describe, it, expect } from "vitest";
import type { ProposalDTO } from "@/lib/dto";
import { becauseFor, sentenceFor, toAnswers } from "./sheet";

function card(over: Partial<ProposalDTO> = {}): ProposalDTO {
  return {
    id: 1,
    kind: "task_overdue",
    source: "task",
    title: "6 tasks in Atlas rollout are overdue",
    detail: "Oldest due 2026-11-01, 33 days ago. Nothing set aside for any of them today.",
    rank: 0.75,
    createdAt: "2026-11-15T17:41:46.011Z",
    dismissRate: 0,
    count: 6,
    origin: { label: "Atlas rollout", href: "/c/atlas-rollout" },
    destination: null,
    rows: [],
    brief: null,
    ...over,
  };
}

const row = (ref: number, title: string, where: string, waitedDays = 33) => ({ ref, title, where, waitedDays });

describe("folding cards into answers", () => {
  it("folds every overdue card into one answer, because they take the same answer", () => {
    const answers = toAnswers([
      card({ id: 19, rows: [row(3, "Audit one week of meetings", "Atlas rollout"), row(4, "Decline half of those", "Atlas rollout")] }),
      card({ id: 20, rank: 0.7, rows: [row(9, "Create the three logs", "Q1 research")] }),
    ]);

    expect(answers).toHaveLength(1);
    expect(answers[0]!.proposalIds).toEqual([19, 20]);
    expect(sentenceFor(answers[0]!, 3)).toBe("Plan the three overdue tasks for today.");
    // Every row the count was made of, so the sentence is something you can agree to.
    expect(answers[0]!.rows.map((r) => r.ref)).toEqual([3, 4, 9]);
  });

  it("counts down with the rows, so the sentence never overstates the press", () => {
    const [answer] = toAnswers([card({ rows: [row(3, "a", "P"), row(4, "b", "P")] })]);
    expect(sentenceFor(answer!, 2)).toBe("Plan the two overdue tasks for today.");
    expect(sentenceFor(answer!, 1)).toBe("Plan the one overdue task for today.");
  });

  it("folds captures per destination, because two projects are two decisions", () => {
    const answers = toAnswers([
      card({ id: 21, kind: "capture_unfiled", rank: 0.1, destination: "Atlas rollout", detail: "Captured 11 days ago.", rows: [row(0, "Interview loop.md", "Inbox", 11)] }),
      card({ id: 22, kind: "capture_unfiled", rank: 0.1, destination: "Atlas rollout", detail: "Captured 11 days ago.", rows: [row(0, "Rollout notes.md", "Inbox", 11)] }),
      card({ id: 23, kind: "capture_unfiled", rank: 0.1, destination: "Q1 research", detail: "Captured 4 days ago.", rows: [row(0, "Lab notes.md", "Inbox", 4)] }),
    ]);

    expect(answers).toHaveLength(2);
    expect(sentenceFor(answers[0]!, 2)).toBe("File the two loose captures into Atlas rollout.");
    expect(sentenceFor(answers[1]!, 1)).toBe("File the one loose capture into Q1 research.");
  });

  it("never folds the kinds that do not share an answer", () => {
    const answers = toAnswers([
      card({ id: 1, kind: "task_stalled", rows: [row(1, "Map the upstream services", "")] }),
      card({ id: 2, kind: "task_stalled", rank: 0.1, rows: [row(2, "Something else stalled", "")] }),
    ]);
    expect(answers.map((a) => a.proposalIds)).toEqual([[1], [2]]);
    expect(sentenceFor(answers[0]!, 1)).toBe("Take it off the plan.");
  });

  it("marks the prediction as the one answer nothing here can draft", () => {
    const [answer] = toAnswers([card({ kind: "prediction_due", title: "The staging queue will still be backed up", rows: [row(0, "The staging queue will still be backed up", "", 4)] })]);
    expect(answer!.asks).toBe(true);
    expect(sentenceFor(answer!, 1)).toBe("The staging queue will still be backed up");
  });

  it("drops the origin and the brief when it folds, rather than picking one of two", () => {
    const [answer] = toAnswers([
      card({ id: 19, brief: { itemId: 5, title: "Migration plan", excerpt: "froze schema changes" }, rows: [row(3, "a", "P")] }),
      card({ id: 20, rows: [row(9, "b", "Q")] }),
    ]);
    expect(answer!.origin).toBeNull();
    expect(answer!.brief).toBeNull();
  });

  it("keeps them when the answer is a single card", () => {
    const [answer] = toAnswers([card({ rows: [row(3, "a", "P")] })]);
    expect(answer!.origin?.label).toBe("Atlas rollout");
  });

  it("ranks by the worst card in each answer", () => {
    const answers = toAnswers([
      card({ id: 1, kind: "capture_unfiled", rank: 0.08, destination: "P", rows: [row(0, "a", "Inbox", 11)] }),
      card({ id: 2, rank: 0.75, rows: [row(3, "b", "P")] }),
    ]);
    expect(answers.map((a) => a.kind)).toEqual(["task_overdue", "capture_unfiled"]);
  });

  describe("the evidence line", () => {
    it("says where a folded answer's rows sit, then the shared evidence once", () => {
      const [answer] = toAnswers([
        card({ id: 19, rows: [row(3, "a", "Atlas rollout"), row(4, "b", "Atlas rollout")] }),
        card({ id: 20, rows: [row(9, "c", "Q1 research")] }),
      ]);
      expect(becauseFor(answer!, answer!.rows)).toBe(
        "Two in Atlas rollout and one in Q1 research. Oldest due 2026-11-01, 33 days ago. Nothing set aside for any of them today.",
      );
    });

    it("follows what is still ticked rather than what was drafted", () => {
      const [answer] = toAnswers([
        card({ id: 19, rows: [row(3, "a", "Atlas rollout"), row(4, "b", "Atlas rollout")] }),
        card({ id: 20, rows: [row(9, "c", "Q1 research"), row(10, "d", "Q1 research")] }),
      ]);
      const live = answer!.rows.filter((r) => r.ref !== 4);
      expect(becauseFor(answer!, live)).toContain("Two in Q1 research and one in Atlas rollout.");
    });

    it("drops the places clause once everything left is in one place, which says nothing", () => {
      const [answer] = toAnswers([
        card({ id: 19, rows: [row(3, "a", "Atlas rollout")] }),
        card({ id: 20, rows: [row(9, "c", "Q1 research")] }),
      ]);
      const live = answer!.rows.filter((r) => r.where === "Q1 research");
      expect(becauseFor(answer!, live)).toBe(card().detail);
    });

    it("borrows the generator's own line when there is nothing to compose", () => {
      const [answer] = toAnswers([card({ rows: [row(3, "a", "P")] })]);
      expect(becauseFor(answer!, answer!.rows)).toBe(card().detail);
    });
  });
});
