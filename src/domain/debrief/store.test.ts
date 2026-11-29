import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";
import { getDebrief, latestPrep, openThreads, recordDebrief, savePrep, MEMORY_DAYS } from "./store";
import type { Debriefed } from "./extract";

const NOW = new Date("2026-11-29T18:00:00.000Z");

function days(n: number): Date {
  return new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);
}

/** A stored debrief, in the shape the route writes. */
function debriefed(items: Partial<Debriefed["items"][number]>[], settled: string[] = []): Debriefed {
  return {
    update: "",
    settled,
    upcoming: [],
    items: items.map((i) => ({ kind: "waiting", what: "a thing", person: null, by: null, draft: "", times: 1, since: null, ...i })),
  };
}

describe("debrief memory", () => {
  let t: TestDb;
  beforeEach(() => (t = makeTestDb()));
  afterEach(() => t.cleanup());

  it("gathers every mention of one person under one thread, oldest first", () => {
    recordDebrief(t.db, { account: "a", result: debriefed([{ kind: "waiting", what: "ORR sign off", person: "Sam" }]), now: days(5) });
    recordDebrief(t.db, { account: "b", result: debriefed([{ kind: "waiting", what: "still no ORR", person: "Sam", by: "Friday" }]), now: days(1) });

    const [thread] = openThreads(t.db, NOW);
    expect(thread.person).toBe("Sam");
    expect(thread.kind).toBe("waiting");
    expect(thread.mentions.map((m) => m.what)).toEqual(["ORR sign off", "still no ORR"]);
    expect(thread.mentions[1].by).toBe("Friday");
  });

  /** The name is what stays stable across days; the words for the thing do not. */
  it("matches on the name however it was capitalised", () => {
    recordDebrief(t.db, { account: "a", result: debriefed([{ what: "the sign off", person: "sam" }]), now: days(3) });
    recordDebrief(t.db, { account: "b", result: debriefed([{ what: "Sam's approval", person: "Sam " }]), now: days(1) });
    expect(openThreads(t.db, NOW)).toHaveLength(1);
  });

  it("keeps the two directions apart, because they are two different messages", () => {
    recordDebrief(t.db, {
      account: "a",
      result: debriefed([
        { kind: "owed", what: "rollback doc", person: "Priya" },
        { kind: "waiting", what: "her headcount numbers", person: "Priya" },
      ]),
      now: days(2),
    });
    expect(openThreads(t.db, NOW).map((x) => x.kind).sort()).toEqual(["owed", "waiting"]);
  });

  /** Without this, a thing that got done keeps arriving as context for three weeks and the drafts
   *  keep escalating about work nobody is waiting for any more. */
  it("stops chasing a thread a later day settled", () => {
    recordDebrief(t.db, { account: "a", result: debriefed([{ what: "ORR sign off", person: "Sam" }]), now: days(5) });
    recordDebrief(t.db, { account: "b", result: debriefed([], ["Sam"]), now: days(1) });
    expect(openThreads(t.db, NOW)).toEqual([]);
  });

  /** Settled in the morning, blocked on them again by the evening: the evening's is still open. */
  it("does not let a settle silence a mention that came after it", () => {
    recordDebrief(t.db, { account: "a", result: debriefed([{ what: "the sign off", person: "Sam" }]), now: days(5) });
    recordDebrief(t.db, { account: "b", result: debriefed([], ["Sam"]), now: days(3) });
    recordDebrief(t.db, { account: "c", result: debriefed([{ what: "the new review", person: "Sam" }]), now: days(1) });

    const [thread] = openThreads(t.db, NOW);
    expect(thread.mentions.map((m) => m.what)).toEqual(["the new review"]);
  });

  it("forgets past the window, because a thread nobody has mentioned in three weeks is not work", () => {
    recordDebrief(t.db, { account: "a", result: debriefed([{ what: "ancient", person: "Sam" }]), now: days(MEMORY_DAYS + 1) });
    expect(openThreads(t.db, NOW)).toEqual([]);
  });

  it("ignores the kinds nobody is waiting on, and an item with no name to chase", () => {
    recordDebrief(t.db, {
      account: "a",
      result: debriefed([
        { kind: "did", what: "shipped the migration", person: "Sam" },
        { kind: "waiting", what: "something", person: null },
      ]),
      now: days(1),
    });
    expect(openThreads(t.db, NOW)).toEqual([]);
  });

  /** Briefings are written minutes after the day they came out of, so they are stored on their
   *  own rather than folded back into it. */
  it("keeps a briefing against the day it was prepared from", () => {
    const row = recordDebrief(t.db, { account: "a", result: debriefed([]), now: days(1) });
    savePrep(t.db, row.id, [{ meeting: "ORR review at ten with Sam", opener: "Let us get it signed off.", lines: [] }]);
    expect(getDebrief(t.db, row.id)?.account).toBe("a");
    expect(latestPrep(t.db)[0].meeting).toBe("ORR review at ten with Sam");
  });

  /** The newest, not "the ones still ahead": nothing here resolves "ten tomorrow" to an hour, so
   *  the next debrief replacing them is the only expiry that cannot be wrong. */
  it("shows the newest day's briefings and forgets the one before", () => {
    const first = recordDebrief(t.db, { account: "a", result: debriefed([]), now: days(2) });
    savePrep(t.db, first.id, [{ meeting: "yesterday's review", opener: "", lines: [] }]);
    recordDebrief(t.db, { account: "b", result: debriefed([]), now: days(1) });
    expect(latestPrep(t.db)).toEqual([]);
  });

  it("has no briefings to show before anybody has said anything", () => {
    expect(latestPrep(t.db)).toEqual([]);
  });

  it("survives a row it cannot parse rather than losing the whole memory", () => {
    recordDebrief(t.db, { account: "bad", result: "not the shape at all", now: days(2) });
    recordDebrief(t.db, { account: "a", result: debriefed([{ what: "ORR sign off", person: "Sam" }]), now: days(1) });
    expect(openThreads(t.db, NOW)).toHaveLength(1);
  });
});
