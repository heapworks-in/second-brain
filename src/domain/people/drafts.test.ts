import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";
import { observations, people } from "@/db/schema";
import { eq } from "drizzle-orm";
import { confirmPerson, createPerson, discardPerson, listPeople } from "./index";
import { actorEvidence, draftName, draftPeople, draftProfile, listDrafts, looksLikeAnApp } from "./drafts";

const NOW = new Date("2026-12-04T10:00:00.000Z");

/** A Slack row as the activity helper writes them: a handle, a channel, and no body worth keeping. */
function seen(t: TestDb, over: { handle: string; name?: string; at: string; channel?: string; kind?: string; id?: string }) {
  t.db
    .insert(observations)
    .values({
      source: "slack",
      externalId: over.id ?? `${over.handle}-${over.at}`,
      at: over.at,
      kind: over.kind ?? "broadcast",
      actorHandle: over.handle,
      actorName: over.name ?? over.handle,
      text: "",
      context: over.channel ?? "#platform",
      meta: "{}",
      createdAt: over.at,
      updatedAt: over.at,
    })
    .run();
}

describe("drafting people from what a source named", () => {
  let t: TestDb;
  beforeEach(() => {
    t = makeTestDb();
  });
  afterEach(() => t.cleanup());

  it("drafts one person per handle, with the evidence folded into a description", () => {
    seen(t, { handle: "northwind-tom", at: "2026-10-08T19:01:14.000Z" });
    seen(t, { handle: "northwind-tom", at: "2026-11-09T21:54:19.000Z" });
    seen(t, { handle: "northwind-dana-whitfield", name: "Northwind-Dana Whitfield", at: "2026-11-11T20:37:35.000Z" });

    const drafted = draftPeople(t.db, NOW);
    expect(drafted.map((p) => p.name).sort()).toEqual(["Dana Whitfield", "Tom"]);
    // Both carry the organisation, and its capitals come from the one actor who spelled it.
    expect(drafted.every((p) => p.organization === "Northwind")).toBe(true);
    expect(drafted.every((p) => p.status === "draft")).toBe(true);

    const tom = drafted.find((p) => p.name === "Tom")!;
    expect(tom.sourceRef).toBe("slack:northwind-tom");
    expect(tom.profile).toContain("Seen 2 times in #platform between 8 October and 9 November 2026.");
    expect(tom.profile).toContain("announcement to the room");
  });

  it("keeps drafts out of the roster until they are saved", () => {
    seen(t, { handle: "northwind-tom", at: "2026-11-09T21:54:19.000Z" });
    // Saved earlier, with the organisation filled in -- which is how this handle gets split at
    // all: one lone `northwind-` prefix is ambiguous until you have confirmed the company once.
    createPerson(t.db, { name: "Dana Whitfield", organization: "Northwind" });
    draftPeople(t.db, NOW);

    // A drafted name is not yet a claim that this person exists, so nothing that reads the roster
    // -- counts, pickers, the mention list -- can see them.
    expect(listPeople(t.db).map((p) => p.name)).toEqual(["Dana Whitfield"]);
    expect(listDrafts(t.db).map((p) => p.name)).toEqual(["Tom"]);
  });

  it("saving a draft claims the rows it was drafted from", () => {
    seen(t, { handle: "northwind-tom", at: "2026-11-09T21:54:19.000Z" });
    seen(t, { handle: "northbot", name: "NorthBot", at: "2026-10-28T21:25:20.000Z" });
    const [tom] = draftPeople(t.db, NOW).filter((p) => p.sourceRef === "slack:northwind-tom");

    confirmPerson(t.db, tom!.id);
    expect(listPeople(t.db).map((p) => p.sourceRef)).toEqual(["slack:northwind-tom"]);
    // Which is what makes the next thing he sends attach to him rather than start a draft again.
    const rows = t.db.select().from(observations).where(eq(observations.actorHandle, "northwind-tom")).all();
    expect(rows.map((o) => o.personId)).toEqual([tom!.id]);
    expect(t.db.select().from(observations).where(eq(observations.actorHandle, "northbot")).get()?.personId).toBeNull();
  });

  it("a discarded draft is never offered again, and drafting twice adds nobody", () => {
    seen(t, { handle: "northbot", name: "NorthBot", at: "2026-10-28T21:25:20.000Z" });
    const [bot] = draftPeople(t.db, NOW);
    expect(bot!.profile).toContain("Looks like an app rather than a person.");

    discardPerson(t.db, bot!.id);
    seen(t, { handle: "northbot", name: "NorthBot", at: "2026-11-30T09:00:00.000Z", id: "northbot-again" });
    expect(draftPeople(t.db, NOW)).toEqual([]);
    expect(listDrafts(t.db)).toEqual([]);
    // The tombstone is the whole mechanism: the row stays so the handle stays refused.
    expect(t.db.select().from(people).where(eq(people.id, bot!.id)).get()?.status).toBe("discarded");
  });

  it("someone you entered yourself is deleted rather than tombstoned", () => {
    const ada = createPerson(t.db, { name: "Ada Lovelace" });
    discardPerson(t.db, ada.id);
    expect(t.db.select().from(people).all()).toEqual([]);
  });

  it("splits a handle into a person and an organisation only on evidence", () => {
    const base = { sourceRef: "slack:x", source: "slack", handle: "x", seen: 1, firstSeen: "", lastSeen: "", channels: [], kinds: [] };
    const orgs = new Map([["northwind", "Northwind"]]);

    // A prefix more than one actor shares is an organisation.
    expect(draftName({ ...base, displayName: "northwind-tom" }, orgs)).toEqual({ name: "Tom", organization: "Northwind" });
    // So is one followed by something shaped like a person's name.
    expect(draftName({ ...base, displayName: "Acme-Jane Smith" }, new Map())).toEqual({ name: "Jane Smith", organization: "Acme" });
    // A hyphen is also just a hyphen.
    expect(draftName({ ...base, displayName: "Jean-Paul" }, new Map())).toEqual({ name: "Jean-Paul", organization: "" });
    // Casing the source gave us is left alone.
    expect(draftName({ ...base, displayName: "McKinsey" }, new Map())).toEqual({ name: "McKinsey", organization: "" });
  });

  it("names a single sighting by its day, and says where it was", () => {
    seen(t, { handle: "ravi", at: "2026-12-01T12:00:00.000Z", channel: "#platform", kind: "mention" });
    const [e] = actorEvidence(t.db);
    expect(draftProfile(e!)).toBe("Seen 1 time in #platform on 1 December 2026.");
  });

  it("recognises the handles that are not people", () => {
    expect(looksLikeAnApp("northbot", "NorthBot")).toBe(true);
    expect(looksLikeAnApp("github", "GitHub")).toBe(false);
    expect(looksLikeAnApp("alerts-prod", "Alerts")).toBe(true);
  });
});
