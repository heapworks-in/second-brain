import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import type { DB } from "@/db/client";
import { observations, people, type Person } from "@/db/schema";
import { uniqueSlug } from "./index";

/**
 * Who has been seen, and what is actually known about them.
 *
 * Every field here was read off rows that already exist -- a handle, a display name, a channel, a
 * count and two dates. Nothing is inferred and nothing is asked of a model, because a roster is
 * reference data: a confidently invented job title would be repeated back to you for months as
 * though you had written it. What this does instead is assemble the facts into a sentence and
 * hand you the pen.
 */
export interface ActorEvidence {
  /** `slack:northwind-tom` -- identity for the draft, and the tombstone if you discard it. */
  sourceRef: string;
  source: string;
  handle: string;
  /** What the source calls them, which is often the handle again. */
  displayName: string;
  seen: number;
  firstSeen: string;
  lastSeen: string;
  /** Where they were seen, already in the source's own notation: `#platform`. */
  channels: string[];
  /** The row kinds behind the count, which is how "six messages" becomes "six announcements". */
  kinds: string[];
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A date a person would write, from an ISO timestamp, without a locale deciding it. */
function onDay(iso: string, withYear: boolean): string {
  const d = new Date(iso);
  const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return withYear ? `${day} ${d.getUTCFullYear()}` : day;
}

/** An app posting to a channel is not somebody to keep a profile on, so it is said out loud. */
export function looksLikeAnApp(handle: string, displayName: string): boolean {
  return /(^|[-_\s])(bot|app|notifications?|alerts?|noreply|no-reply)([-_\s]|$)|bot$/i.test(handle) || /(^|[-_\s])bot([-_\s]|$)|bot$/i.test(displayName);
}

function titleCase(s: string): string {
  // Only when the source gave us no casing of its own: `northwind-tom` is a handle, `McKinsey`
  // is a name, and lowercasing the second to re-case it would be worse than leaving it.
  if (s !== s.toLowerCase()) return s;
  return s.replace(/(^|[\s-])([a-z])/g, (_, lead, ch) => lead + ch.toUpperCase());
}

/**
 * A name and an organisation out of `Northwind-Dana Whitfield`.
 *
 * Two signals, both dull and both checkable: a prefix is an organisation if more than one actor
 * shares it, or if what follows it looks like a person's name (it has a space in it). Anything
 * else stays whole, because a hyphen is also just a hyphen -- `Jean-Paul` is not an org called
 * Jean. The casing comes from whichever actor spelled it with casing, so one `Northwind-Percy
 * Hernandez` fixes the capitals for `northwind-tom` too.
 */
export function draftName(evidence: ActorEvidence, orgs: Map<string, string>): { name: string; organization: string } {
  const raw = evidence.displayName.trim() || evidence.handle;
  const cut = raw.indexOf("-");
  if (cut > 0) {
    const prefix = raw.slice(0, cut).trim();
    const rest = raw.slice(cut + 1).trim();
    const known = orgs.get(prefix.toLowerCase());
    if (rest && (known !== undefined || rest.includes(" "))) {
      return { name: titleCase(rest), organization: known ?? titleCase(prefix) };
    }
  }
  return { name: titleCase(raw), organization: "" };
}

/**
 * The description, drafted from what the rows say and nothing else.
 *
 * It opens with how often and where, because that is the part you cannot reconstruct from memory
 * three weeks later, and it ends by saying what kind of contact it was -- a room they announce
 * into is a different relationship from one that writes to you, and the desk treats them
 * differently too.
 */
export function draftProfile(e: ActorEvidence): string {
  const where = e.channels.length > 0 ? ` in ${e.channels.slice(0, 3).join(", ")}` : "";
  const sameDay = e.firstSeen.slice(0, 10) === e.lastSeen.slice(0, 10);
  const when = sameDay ? `on ${onDay(e.lastSeen, true)}` : `between ${onDay(e.firstSeen, false)} and ${onDay(e.lastSeen, true)}`;
  const lines = [`Seen ${e.seen} ${e.seen === 1 ? "time" : "times"}${where} ${when}.`];
  if (e.kinds.length === 1 && e.kinds[0] === "broadcast") {
    lines.push("Every message was an announcement to the room rather than anything addressed to you, which is why none of them reached the desk.");
  }
  if (looksLikeAnApp(e.handle, e.displayName)) {
    lines.push("Looks like an app rather than a person.");
  }
  return lines.join(" ");
}

/** Everyone a source has named, with the evidence behind them, newest contact first. */
export function actorEvidence(db: DB): ActorEvidence[] {
  const rows = db
    .select({
      source: observations.source,
      handle: observations.actorHandle,
      displayName: sql<string | null>`max(${observations.actorName})`,
      seen: sql<number>`count(*)`,
      firstSeen: sql<string>`min(${observations.at})`,
      lastSeen: sql<string>`max(${observations.at})`,
      channels: sql<string | null>`group_concat(distinct ${observations.context})`,
      kinds: sql<string | null>`group_concat(distinct ${observations.kind})`,
    })
    .from(observations)
    .where(and(isNotNull(observations.actorHandle), ne(observations.actorHandle, "")))
    .groupBy(observations.source, observations.actorHandle)
    .all();

  return rows
    .filter((r) => r.handle !== null)
    .map((r) => ({
      sourceRef: `${r.source}:${r.handle}`,
      source: r.source,
      handle: r.handle!,
      displayName: r.displayName ?? r.handle!,
      seen: Number(r.seen),
      firstSeen: r.firstSeen,
      lastSeen: r.lastSeen,
      channels: (r.channels ?? "").split(",").filter((c) => c.length > 0),
      kinds: (r.kinds ?? "").split(",").filter((k) => k.length > 0),
    }))
    .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
}

/**
 * Prefixes worth treating as organisations: the ones more than one actor shares, plus every
 * organisation you have already confirmed on somebody.
 *
 * The second half is the part that improves with use. On its own `northwind-tom` is ambiguous --
 * `northwind` could be a company or half a surname, and guessing wrong puts a mangled name in your
 * roster -- so a lone unknown prefix is left alone for you to fix. Fix it once, by saving Percy
 * Hernandez at Northwind, and every later handle from the same company is split correctly without
 * being asked again.
 */
function organisations(db: DB, all: ActorEvidence[]): Map<string, string> {
  const counts = new Map<string, { n: number; cased: string | null }>();
  for (const e of all) {
    const raw = e.displayName.trim() || e.handle;
    const cut = raw.indexOf("-");
    if (cut <= 0) continue;
    const prefix = raw.slice(0, cut).trim();
    const key = prefix.toLowerCase();
    const seen = counts.get(key) ?? { n: 0, cased: null };
    counts.set(key, { n: seen.n + 1, cased: seen.cased ?? (prefix !== key ? prefix : null) });
  }
  const orgs = new Map<string, string>();
  for (const [key, { n, cased }] of counts) {
    if (n > 1) orgs.set(key, cased ?? titleCase(key));
  }
  for (const row of db.select({ organization: people.organization }).from(people).where(ne(people.organization, "")).all()) {
    orgs.set(row.organization.toLowerCase(), row.organization);
  }
  return orgs;
}

/**
 * Draft everybody a source has named who is not already somebody here.
 *
 * Idempotent on `sourceRef`, and that is the whole of the discard mechanism: a draft you throw
 * away keeps its row with `status = 'discarded'`, so this skips it for good without needing a
 * second list of refusals to keep in step. Returns only what it newly drafted, so a sweep can
 * say "two people drafted" rather than "nothing changed".
 */
export function draftPeople(db: DB, now: Date): Person[] {
  const all = actorEvidence(db);
  if (all.length === 0) return [];
  const known = new Set(
    db
      .select({ ref: people.sourceRef })
      .from(people)
      .where(ne(people.sourceRef, ""))
      .all()
      .map((r) => r.ref),
  );
  const orgs = organisations(db, all);
  const at = now.toISOString();

  const drafted: Person[] = [];
  for (const e of all) {
    if (known.has(e.sourceRef)) continue;
    const { name, organization } = draftName(e, orgs);
    if (!name) continue;
    const row = db
      .insert(people)
      .values({
        name,
        slug: uniqueSlug(db, name),
        profile: draftProfile(e),
        organization,
        team: "",
        title: "",
        sourceRef: e.sourceRef,
        status: "draft",
        createdAt: at,
        updatedAt: at,
      })
      .returning()
      .get();
    if (row) drafted.push(row);
  }
  return drafted;
}

/** The drafts waiting on you, each with the evidence that produced it. */
export function listDrafts(db: DB): (Person & { evidence: ActorEvidence | null })[] {
  const rows = db.select().from(people).where(eq(people.status, "draft")).all();
  if (rows.length === 0) return [];
  const byRef = new Map(actorEvidence(db).map((e) => [e.sourceRef, e]));
  return rows
    .map((p) => ({ ...p, evidence: byRef.get(p.sourceRef) ?? null }))
    .sort((a, b) => (b.evidence?.lastSeen ?? "").localeCompare(a.evidence?.lastSeen ?? ""));
}
