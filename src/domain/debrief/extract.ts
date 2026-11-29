import { z } from "zod";
import type { ChatProvider } from "@/providers/chat";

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

export const Debriefed = z.object({
  items: z.array(DebriefItem).default([]),
  /** The day, written as the update the person would otherwise have to compose tomorrow. */
  update: z.string().default(""),
});
export type Debriefed = z.infer<typeof Debriefed>;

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
  "For `owed` and `waiting`, write the actual message in `draft`: what they would send that person,",
  "in plain words, two or three sentences at most, no greeting padding and no sign-off. Write it as",
  "them, in first person. For the other kinds leave `draft` empty.",
  "",
  "Then write `update`: the status update for this day, as they would post it. Lead with what moved,",
  "name what is blocked, and say what is next. No preamble, no bullet characters, no headings.",
  "",
  "Use only what the account says. Do not invent a name, a date, a number or a commitment that is",
  "not in it. If the account mentions nothing of a kind, emit no items of that kind.",
].join("\n");

/** Said rather than typed, so it arrives with filler, repetition and no punctuation to speak of.
 *  Trimmed only: cleaning it up is the model's job and a regex that "tidies" speech removes the
 *  hesitation that marks the thing the person is unsure about. */
export function debriefPrompt(account: string, today: string): string {
  return [`Today is ${today}.`, "", "The account:", account.trim()].join("\n");
}

export class EmptyDebrief extends Error {}

export async function extractDebrief(chat: ChatProvider, account: string, now: Date): Promise<Debriefed> {
  if (!account.trim()) throw new EmptyDebrief("Nothing was said");
  const raw = await chat.structured({
    system: SYSTEM,
    user: debriefPrompt(account, now.toISOString().slice(0, 10)),
    schema: Debriefed,
    name: "debrief",
    description: "The work a day leaves behind, with the messages already written.",
  });
  const parsed = Debriefed.parse(raw);
  // A draft on a kind nobody is waiting on is the model filling a field because the field is
  // there. Dropped rather than shown: a message with no recipient is something to read, puzzle
  // over, and not send.
  return {
    update: parsed.update.trim(),
    items: parsed.items
      .filter((item) => item.what.trim())
      .map((item) => ({
        ...item,
        what: item.what.trim(),
        person: item.person?.trim() || null,
        by: item.by?.trim() || null,
        draft: item.kind === "owed" || item.kind === "waiting" ? item.draft.trim() : "",
      })),
  };
}

/** What the desk would call each kind, and whether accepting it puts a task on your own list. */
export const KIND_INTENT: Record<DebriefKind, { label: string; mine: boolean }> = {
  owed: { label: "You owe", mine: true },
  waiting: { label: "Waiting on", mine: true },
  did: { label: "Done", mine: false },
  decided: { label: "Decided", mine: false },
  blocked: { label: "Blocked", mine: true },
};
