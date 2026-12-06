import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";
import { proposals } from "@/db/schema";
import { deskPayload } from "./index";
import { completeTask, createTask } from "@/domain/tasks";

let t: TestDb;
afterEach(() => t?.cleanup());

/** Local midnight on the 11th, and the half hour after it. */
const JUST_AFTER_MIDNIGHT = new Date(2026, 10, 11, 0, 30);

function decided(at: Date) {
  t.db
    .insert(proposals)
    .values({
      kind: "task_stalled",
      source: "task",
      sourceRef: `task:${at.getTime()}`,
      title: "Answer the auditors",
      detail: "",
      payload: "{}",
      rank: 0.5,
      state: "accepted",
      decidedAt: at.toISOString(),
      createdAt: at.toISOString(),
    })
    .run();
}

describe("deskPayload: what counts as answered today", () => {
  /**
   * The bug this exists for: the count compared a UTC timestamp against local midnight written
   * with a `Z` on the end. East of UTC that made every decision between local midnight and UTC
   * midnight read as yesterday's -- here, the first 5.5 hours of every day.
   *
   * Written in local time on both sides deliberately, so it holds in any timezone rather than
   * only in the one that happened to expose it.
   */
  it("counts a decision made just after local midnight, not one from just before it", () => {
    t = makeTestDb();
    decided(new Date(2026, 10, 11, 0, 10));
    decided(new Date(2026, 10, 10, 23, 50));
    expect(deskPayload(t.db, JUST_AFTER_MIDNIGHT).decidedToday).toBe(1);
  });

  it("counts nothing on a day with no decisions", () => {
    t = makeTestDb();
    decided(new Date(2026, 10, 10, 12, 0));
    expect(deskPayload(t.db, JUST_AFTER_MIDNIGHT).decidedToday).toBe(0);
  });
});

/* Before the review band there was no way to finish a task, so a card could never go stale
   between sweeps. Now ticking yesterday off must not leave today offering the same work. */
describe("a card whose work was finished since the sweep", () => {
  let fresh: TestDb;
  beforeEach(() => {
    fresh = makeTestDb();
  });
  afterEach(() => fresh.cleanup());

  const NOW = new Date("2026-12-06T09:00:00.000Z");

  function overdueCard(db: TestDb["db"], taskIds: number[]) {
    db.insert(proposals)
      .values({
        kind: "task_overdue",
        source: "task",
        sourceRef: "container:1:overdue",
        title: `${taskIds.length} tasks are overdue`,
        detail: "Oldest due 2026-11-01.",
        payload: JSON.stringify({ taskIds, count: taskIds.length }),
        rank: 0.75,
        createdAt: NOW.toISOString(),
      })
      .run();
  }

  it("stops counting the ones that are done", () => {
    const db = fresh.db;
    const a = createTask(db, { title: "Still open", dueDate: "2026-11-01" });
    const b = createTask(db, { title: "Finished this morning", dueDate: "2026-11-01" });
    overdueCard(db, [a.id, b.id]);
    completeTask(db, b.id);

    const card = deskPayload(db, NOW).proposals.find((p) => p.kind === "task_overdue");
    expect(card?.rows.map((r) => r.title)).toEqual(["Still open"]);
  });

  it("leaves the page entirely once none of its work is left", () => {
    const db = fresh.db;
    const a = createTask(db, { title: "Finished this morning", dueDate: "2026-11-01" });
    overdueCard(db, [a.id]);
    completeTask(db, a.id);

    expect(deskPayload(db, NOW).proposals.filter((p) => p.kind === "task_overdue")).toEqual([]);
  });
});
