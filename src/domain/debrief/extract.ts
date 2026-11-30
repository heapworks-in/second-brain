import { z } from "zod";
import type { ChatProvider } from "@/providers/chat";
import type { Thread } from "./store";

/**
 * Turn a spoken-aloud account of a working day into the work it implies, with the messages
 * already written.
 *
 * This exists because of a constraint, not a preference. The job happens on a laptop whose data
 * cannot leave it, so no adaptor, feed or API can reach it -- the only channel that stays clean
 * is a person recounting their own day on their own machine. That makes the debrief the single
 * input this system has about the work that actually matters, and it has to earn its ninety
 * seconds: a debrief that produced a tidy list would just be the desk's old problem with an
 * extra step in front of it.
 *
 * So the model's job is not to classify. It is to write the things the day has left owing -- the
 * reply to the person waiting, the chase, the status update -- so that what comes back is work
 * finished rather than work recorded. The person is the transport in both directions: they say
 * what happened here, and they retype what comes back over there.
 *
 * One call, one flat array. A 7B model asked for five parallel arrays of nested objects returns
 * something that parses and is wrong; asked for a list of items each carrying a `kind`, it does
 * the same job and gets it right. The discriminator costs a field and buys the accuracy.
 */

export const DEBRIEF_KINDS = ["owed", "waiting", "did", "decided", "blocked"] as const;
export type DebriefKind = (typeof DEBRIEF_KINDS)[number];

/** The kinds that are owed to or awaited from a named person -- the ones a draft is written for,
 *  and the only ones worth remembering between debriefs, because they are the ones that can
 *  still be open tomorrow. */
export const OPEN_KINDS = ["owed", "waiting"] as const satisfies readonly DebriefKind[];
export type OpenKind = (typeof OPEN_KINDS)[number];

export function isOpenKind(kind: string): kind is OpenKind {
  return (OPEN_KINDS as readonly string[]).includes(kind);
}

export const DebriefItem = z.object({
  kind: z.enum(DEBRIEF_KINDS),
  /** The thing itself, in the person's own terms. Short enough to be a task title. */
  what: z.string(),
  /** Who it involves, as the debrief named them. Null when nobody was named. */
  person: z.string().nullable().default(null),
  /** When it is due, as said -- "Thursday", "end of week". Left as written: resolving it to a
   *  date is the accept step's business, and a wrong date silently applied is worse than a
   *  phrase the person can read. */
  by: z.string().nullable().default(null),
  /** The message to send, for the kinds that are owed to or awaited from somebody. Empty for
   *  the kinds nobody is waiting on. */
  draft: z.string().default(""),
});
export type DebriefItem = z.infer<typeof DebriefItem>;

/** What the model is asked for. */
export const Extracted = z.object({
  items: z.array(DebriefItem).default([]),
  /** The day, written as the update the person would otherwise have to compose tomorrow. */
  update: z.string().default(""),
  /** Names whose open thread this day closed, so tomorrow stops chasing them. Without this a
   *  thing that got done would keep arriving as context for three weeks and the drafts would
   *  keep escalating about work nobody is waiting for any more. */
  settled: z.array(z.string()).default([]),
  /** Anything the account said is still ahead, one line each, in the words it was said in. A
   *  debrief is given at the end of a day, which is also the only moment somebody will say out
   *  loud what tomorrow holds -- and prep is worth nothing written the morning of.
   *
   *  Flat strings, and this is not a style preference: asked for `{title, when, who[]}` objects
   *  this field took the extraction from eighteen seconds to a four-minute timeout, every time,
   *  because an array of objects carrying their own arrays is the one shape the grammar lets the
   *  model loop inside. It is the same lesson as the one above about five parallel arrays, and it
   *  cost the same afternoon twice. The line is what a person would say -- "ORR review at ten
   *  with Sam and Priya" -- and everything downstream reads it as that. */
  upcoming: z.array(z.string()).default([]),
});
export type Extracted = z.infer<typeof Extracted>;

/** An item with what the earlier debriefs know about it attached. Counted here rather than asked
 *  of the model: "the third time" is arithmetic over rows, and a model that guesses it guesses
 *  high -- which is exactly the number a person would repeat to a colleague. */
export type DebriefedItem = DebriefItem & {
  /** How many debriefs this thread has appeared in, today included. 1 means new. */
  times: number;
  /** The day it was first raised, or null when today is the first. */
  since: string | null;
};

export interface Debriefed {
  items: DebriefedItem[];
  update: string;
  settled: string[];
  upcoming: string[];
}

const SYSTEM = [
  "You are given a short spoken account of somebody's working day. Turn it into the work it leaves behind.",
  "",
  "For each thing the day left owing, emit one item:",
  "  owed    — they promised somebody something, or somebody is waiting on them",
  "  waiting — they are waiting on somebody else",
  "  did     — finished work worth reporting",
  "  decided — a decision that was made, and what it rules out",
  "  blocked — something stopping them",
  "",
  "Four fields to an item, and the grammar will not stop you putting a value in the wrong one:",
  "  what    — the thing itself, three to eight words, as they said it. Never just a person's name.",
  "  person  — the one name it involves, and nothing else. Null if nobody was named.",
  "  by      — when it is due, in the words it was said in (\"Thursday\", \"end of week\"). Null if no time was given.",
  "  draft   — the message, for `owed` and `waiting` only.",
  "",
  "For `owed` and `waiting`, write the actual message in `draft`: what they would send that person,",
  "in plain words, two or three sentences at most, no greeting padding and no sign-off. Write it as",
  "them, in first person. For the other kinds leave `draft` empty.",
  "",
  "Write every draft as a colleague who still needs the thing, not as a record of who is at fault.",
  "Never count how many times it has been asked for: not \"I have asked three times now\", not \"twice",
  "now\", not \"again\", no number and no tally of any kind, however true it is. And never write \"as I",
  "mentioned\", \"as discussed\", \"just following up again\" or \"per my last message\". If it has been",
  "raised before, say so once and",
  "lightly, then give the reason it matters now — the date, the dependency, the thing it is holding up —",
  "and offer the one thing that would unblock it. The pressure comes from the consequence, not the tone.",
  "",
  "An account of an earlier day may be quoted below. It is this same person on the same work, so use it:",
  "something standing open for a week is more urgent than something raised today, and its draft should say",
  "what has changed since it was last asked. Put in `settled` the name of anybody whose open thread this",
  "day closed, so tomorrow stops chasing them.",
  "",
  "If the account says anything is still ahead — a meeting, a review, a call — put one line in",
  "`upcoming` for each, in the words they used, with the time and the names they gave:",
  "\"ORR review at ten tomorrow with Sam and Priya\". Never a date you worked out yourself, and",
  "never something that has already happened — that one is a `did`.",
  "",
  "Then write `update`: the status update for this day, as they would post it. Lead with what moved,",
  "name what is blocked, and say what is next. No preamble, no bullet characters, no headings.",
  "",
  "Use only what the account and the earlier days say. Do not invent a name, a date, a number or a",
  "commitment that is not in them. If the account mentions nothing of a kind, emit no items of that kind.",
].join("\n");

/** The open threads, as the model reads them: who, how long, and what was said each time. Dates
 *  rather than "two days ago", because the prompt already says what today is and a model doing
 *  its own subtraction gets it wrong in both directions. */
export function threadsBlock(threads: Thread[]): string {
  if (threads.length === 0) return "";
  const lines = ["Still open from earlier days:"];
  for (const thread of threads) {
    const label = thread.kind === "owed" ? "you owe them" : "you are waiting on them";
    lines.push(`  ${thread.person} — ${label}, first raised ${day(thread.mentions[0].at)}, in ${thread.mentions.length} earlier debrief(s):`);
    // `due`, never `said`. `by` is the deadline in the words the debrief used, and labelling it
    // "said" made it the only verb on the line with the thread's person as its nearest subject --
    // so the briefing came back "the ORR sign-off which you said would be ready Friday" about a
    // Friday that was the freeze, nobody's promise. A SYSTEM rule forbids exactly that sentence
    // and lost, because the input it guards was asserting it.
    for (const m of thread.mentions) lines.push(`    ${day(m.at)}: ${m.what}${m.by ? ` (due ${m.by})` : ""}`);
  }
  return lines.join("\n");
}

function day(at: string): string {
  return at.slice(0, 10);
}

/** Said rather than typed, so it arrives with filler, repetition and no punctuation to speak of.
 *  Trimmed only: cleaning it up is the model's job and a regex that "tidies" speech removes the
 *  hesitation that marks the thing the person is unsure about. */
export function debriefPrompt(account: string, today: string, threads: Thread[] = []): string {
  const memory = threadsBlock(threads);
  return [`Today is ${today}.`, "", ...(memory ? [memory, ""] : []), "The account:", account.trim()].join("\n");
}

/** A model with no `null` to reach for writes the word instead. That was a grammar bug and is
 *  fixed there (`json-schema-to-gbnf.ts`), but it is guarded here as well, because `"null"` is a
 *  truthy string and the two fields it lands in are a person's name -- which `findOrCreateActor`
 *  would file as a colleague -- and a message somebody sends. Only the exact word: a real name
 *  this refused would be a worse bug than the one it prevents. */
export function unlessNull(value: string | null | undefined): string | null {
  const text = value?.trim();
  return !text || text.toLowerCase() === "null" ? null : text;
}

export class EmptyDebrief extends Error {}

export async function extractDebrief(chat: ChatProvider, account: string, now: Date, threads: Thread[] = []): Promise<Debriefed> {
  if (!account.trim()) throw new EmptyDebrief("Nothing was said");
  const raw = await chat.structured({
    system: SYSTEM,
    user: debriefPrompt(account, now.toISOString().slice(0, 10), threads),
    schema: Extracted,
    name: "debrief",
    description: "The work a day leaves behind, with the messages already written.",
  });
  const parsed = Extracted.parse(raw);
  const byThread = new Map(threads.map((t) => [key(t.kind, t.person), t]));
  // Anybody still open in this same debrief cannot also have been settled by it. The account
  // "still nothing from sam" came back with Sam as a `waiting` item *and* in `settled`, and of
  // the two readings only one is cheap to be wrong about: settling a name is what makes tomorrow
  // stop chasing it, so a contradiction resolves towards still-open every time. The two lists are
  // both the model's, and this needs no judgment to referee -- a name in both is a name in both.
  const stillOpen = new Set(
    parsed.items.filter((i) => isOpenKind(i.kind)).map((i) => unlessNull(i.person)?.toLowerCase()).filter(Boolean),
  );
  return {
    update: parsed.update.trim(),
    settled: parsed.settled.map((n) => n.trim()).filter((n) => n && !stillOpen.has(n.toLowerCase())),
    upcoming: parsed.upcoming.map((m) => m.trim()).filter(Boolean),
    // A draft on a kind nobody is waiting on is the model filling a field because the field is
    // there. Dropped rather than shown: a message with no recipient is something to read, puzzle
    // over, and not send.
    items: parsed.items
      .filter((item) => item.what.trim())
      .map((item) => {
        const person = unlessNull(item.person);
        const thread = person ? byThread.get(key(item.kind, person)) : undefined;
        return {
          ...item,
          what: item.what.trim(),
          person,
          by: unlessNull(item.by),
          draft: isOpenKind(item.kind) ? (unlessNull(item.draft) ?? "") : "",
          times: (thread?.mentions.length ?? 0) + 1,
          since: thread ? day(thread.mentions[0].at) : null,
        };
      }),
  };
}

/** One thread is one person and one direction. Matched on the name rather than on the thing,
 *  because the name is what stays stable across days: the same sign-off is "the ORR sign off" one
 *  evening and "Sam's approval" the next, and a model reading both knows they are the same. */
export function key(kind: string, person: string): string {
  return `${kind}\u0000${person.trim().toLowerCase()}`;
}

/** What the desk would call each kind, and whether accepting it puts a task on your own list. */
export const KIND_INTENT: Record<DebriefKind, { label: string; mine: boolean }> = {
  owed: { label: "You owe", mine: true },
  waiting: { label: "Waiting on", mine: true },
  did: { label: "Done", mine: false },
  decided: { label: "Decided", mine: false },
  blocked: { label: "Blocked", mine: true },
};
