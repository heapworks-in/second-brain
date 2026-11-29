import { desc, eq, gte } from "drizzle-orm";
import type { DB } from "@/db/client";
import { debriefs, type Debrief } from "@/db/schema";
import { Extracted, isOpenKind, key, type OpenKind } from "./extract";
import type { MeetingPrep } from "./prep";

/**
 * What earlier debriefs still know.
 *
 * The one thing a debrief could not do on its own: it read every day cold, so a commitment made
 * a fortnight ago and chased three times arrived looking exactly like one made this afternoon,
 * and the draft it produced said the same thing every time. This turns the rows into the few
 * lines of context that make the difference -- who is still waiting, since when, and what was
 * said each time.
 */

/** How far back a debrief remembers. Three weeks is long enough to cover a holiday and a sprint,
 *  and short enough that a thread nobody has mentioned in that long has stopped being work and
 *  become a thing to let go of. */
export const MEMORY_DAYS = 21;

export interface Mention {
  at: string;
  what: string;
  by: string | null;
}

export interface Thread {
  person: string;
  kind: OpenKind;
  /** Oldest first, so the first one is when it started. */
  mentions: Mention[];
}

export function recordDebrief(db: DB, input: { account: string; result: unknown; now?: Date }): Debrief {
  const at = (input.now ?? new Date()).toISOString();
  return db
    .insert(debriefs)
    .values({ at, account: input.account, result: JSON.stringify(input.result), createdAt: at })
    .returning()
    .get();
}

function parse(row: Debrief): Extracted {
  try {
    return Extracted.parse(JSON.parse(row.result));
  } catch {
    // A row written by an older shape, or half-written. It contributes nothing rather than
    // taking the whole memory down with it.
    return { items: [], update: "", settled: [], upcoming: [] };
  }
}

export function getDebrief(db: DB, id: number): Debrief | undefined {
  return db.select().from(debriefs).where(eq(debriefs.id, id)).get();
}

/** The briefings, once the second pass has written them. */
export function savePrep(db: DB, id: number, meetings: MeetingPrep[]): void {
  db.update(debriefs).set({ prep: JSON.stringify(meetings) }).where(eq(debriefs.id, id)).run();
}

/**
 * The most recent debrief's briefings -- what the page shows when you arrive in the morning
 * having said nothing yet.
 *
 * The newest, not "the ones still ahead". Nothing here resolves "ten tomorrow" to an hour, so
 * nothing here can know a meeting has passed; the next debrief replaces these, which is the only
 * expiry that cannot be wrong. A briefing for a meeting you have already had is a briefing you
 * ignore, and that costs a glance. One that vanished at the wrong hour costs the meeting.
 */
export function latestPrep(db: DB): MeetingPrep[] {
  const row = db.select().from(debriefs).orderBy(desc(debriefs.at), desc(debriefs.id)).limit(1).get();
  if (!row) return [];
  try {
    const parsed: unknown = JSON.parse(row.prep);
    return Array.isArray(parsed) ? (parsed as MeetingPrep[]) : [];
  } catch {
    return [];
  }
}

/**
 * The open threads, newest-mentioned first.
 *
 * Walked newest to oldest so a day that closed something can silence what came before it: the
 * names a debrief `settled` suppress every earlier mention of that person, and only earlier ones
 * -- settling Sam in the morning and being blocked on Sam again by the evening is two different
 * things, and the evening's is still open.
 */
export function openThreads(db: DB, now = new Date(), days = MEMORY_DAYS): Thread[] {
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
  const rows = db.select().from(debriefs).where(gte(debriefs.at, since)).orderBy(desc(debriefs.at), desc(debriefs.id)).all();

  const settled = new Set<string>();
  const threads = new Map<string, Thread>();
  for (const row of rows) {
    const result = parse(row);
    for (const item of result.items) {
      const person = item.person?.trim();
      if (!person || !isOpenKind(item.kind) || !item.what.trim()) continue;
      if (settled.has(person.toLowerCase())) continue;
      const k = key(item.kind, person);
      const thread = threads.get(k) ?? { person, kind: item.kind, mentions: [] };
      // Rows arrive newest first and mentions read oldest first, so each one goes on the front.
      thread.mentions.unshift({ at: row.at, what: item.what.trim(), by: item.by?.trim() || null });
      threads.set(k, thread);
    }
    for (const name of result.settled) settled.add(name.trim().toLowerCase());
  }
  return [...threads.values()];
}
