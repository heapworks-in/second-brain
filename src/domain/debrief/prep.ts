import { z } from "zod";
import type { ChatProvider } from "@/providers/chat";
import { KIND_INTENT, isOpenKind, threadsBlock, type Debriefed } from "./extract";
import type { Thread } from "./store";

/**
 * What you walk into a meeting with, written the evening before.
 *
 * Prep is the one piece of this that cannot be done when it is wanted. It is wanted at 09:55 for
 * a ten o'clock, and at 09:55 nobody is going to give an account of anything -- so it has to be
 * produced out of the debrief that already happens at the end of the day before, and still be
 * there in the morning. That is the whole reason it rides on the debrief rather than on a
 * calendar: there is no calendar, and there was never going to be one.
 *
 * One model call per meeting, not one for the lot. The lesson is two files old: a 7B model handed
 * a nested array of objects each carrying their own arrays returns something that parses and is
 * wrong. Per meeting the schema is flat -- a string and a list of `{kind, text}` -- and two
 * meetings cost two calls of ten seconds, which nobody is sitting watching anyway.
 */

export const PREP_KINDS = ["carry", "say", "ask"] as const;
export type PrepKind = (typeof PREP_KINDS)[number];

export const PrepLine = z.object({
  kind: z.enum(PREP_KINDS),
  text: z.string(),
});
export type PrepLine = z.infer<typeof PrepLine>;

export const Prepared = z.object({
  /** The first thing out of your mouth. A meeting that opens with somebody working out what it is
   *  for has already lost its first five minutes. */
  opener: z.string().default(""),
  lines: z.array(PrepLine).default([]),
});
export type Prepared = z.infer<typeof Prepared>;

/** A meeting with its briefing attached, which is what gets stored and shown. `meeting` is the
 *  line the debrief gave -- "ORR review at ten tomorrow with Sam and Priya" -- kept whole for the
 *  same reason `by` is kept as spoken: it is already the clearest form of itself. */
export type MeetingPrep = Prepared & { meeting: string };

export const PREP_INTENT: Record<PrepKind, { label: string }> = {
  carry: { label: "Open" },
  say: { label: "Say" },
  ask: { label: "Ask" },
};

const SYSTEM = [
  "You are preparing somebody for a meeting they have tomorrow. You are given the meeting, who is in",
  "it, what their day left owing, and what is still open between them and the people in the room.",
  "",
  "Write what they walk in with, as one flat list of lines, each with a kind:",
  "  carry — something already open with somebody who will be in this room. Only from the section",
  "          headed \"Open with people in this room\" — if that section is not there, write no",
  "          `carry` lines at all. Name the person, and keep the direction the section gives:",
  "          what they owe is not the same sentence as what they are owed.",
  "  say   — a point they should make, written as the sentence they would actually say out loud.",
  "  ask   — a question to put to the room, written the way they would ask it.",
  "",
  "Then write `opener`: the first thing out of their mouth once it starts. One or two sentences that",
  "say what the meeting is for and what would make it a good one.",
  "",
  "Every meeting gets `say` and `ask` lines, drawn from where they stand — a briefing that is an",
  "opener and nothing else is not a briefing. A one-to-one with nobody from an open thread in it is",
  "the meeting where what they are blocked on matters most, not the one that needs least.",
  "",
  "Three to six lines in total. A briefing nobody can hold in their head on the way to the room is",
  "worse than no briefing. Use only what is below: do not invent an attendee, a date, a number, a",
  "decision or a commitment. Say how long something has been open only where a date is given, and",
  "never turn a deadline into the day something started. A date is a date somebody in the account",
  "named: never write that a person said, promised or agreed anything unless it says they did.",
  "",
  "A deadline is marked `due`, and it is somebody's deadline, not anybody's promise: \"due Friday\"",
  "is the whole of what is known. Write it as it is given and put no tense on it — not \"was due last",
  "Friday\", not \"which they said would be ready Friday\". You are not told which Friday it is, and a",
  "line read aloud in the room is where being wrong about that costs something.",
].join("\n");

export function prepPrompt(meeting: string, threads: Thread[], today: Debriefed | null): string {
  const parts = [`The meeting: ${meeting}`];
  // Headed so the model can tell the two apart, because they license different sentences. Handed
  // one undifferentiated pile it wrote the Dimitri one-to-one a briefing about what Sam and Priya
  // owed -- neither of whom was in that room.
  const memory = threadsBlock(threads);
  if (memory) parts.push("", memory.replace("Still open from earlier days:", "Open with people in this room:"));
  // Only what today left owing, and the direction said out loud. Without it the model reads "the
  // rollback doc (Priya)" and guesses, which is a fifty-fifty on whether you walk in chasing
  // somebody for the thing you owe them.
  const owing = (today?.items ?? []).filter((i) => isOpenKind(i.kind));
  if (owing.length > 0) {
    parts.push(
      "",
      "Where you stand otherwise, as of today — context for what to say, not things this room owes you:",
      // `due`, the same word `threadsBlock` uses, rather than a bare date after a dash. An
      // unlabelled phrase is one the model names for itself, and what it reached for was a tense.
      ...owing.map((i) => `  ${KIND_INTENT[i.kind].label.toLowerCase()}${i.person ? ` ${i.person}` : ""}: ${i.what}${i.by ? ` — due ${i.by}` : ""}`),
    );
  }
  return parts.join("\n");
}

/** Whether a name is in the line as a name, rather than inside another word -- "Sam" is in
 *  "Samantha" and in "the same review", and neither is Sam. */
export function namedIn(line: string, person: string): boolean {
  const name = person.trim();
  if (!name) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\p{L}\\p{N}]|$)`, "iu").test(line);
}

/** The open threads with anybody the line names.
 *
 *  Matched here rather than by the model, the same way the repeat count is: the name is the stable
 *  thing, finding it is a string comparison, and a model asked to do both the retrieval and the
 *  judgment does the retrieval badly. It gets the threads that are relevant and decides what to do
 *  with them. */
export function threadsFor(meeting: string, threads: Thread[]): Thread[] {
  return threads.filter((t) => namedIn(meeting, t.person));
}

export async function prepareMeeting(chat: ChatProvider, meeting: string, threads: Thread[], today: Debriefed | null): Promise<MeetingPrep> {
  const inRoom = threadsFor(meeting, threads);
  const raw = await chat.structured({
    system: SYSTEM,
    user: prepPrompt(meeting, inRoom, today),
    schema: Prepared,
    name: "meeting_prep",
    description: "What somebody walks into a meeting with.",
  });
  const parsed = Prepared.parse(raw);
  // `Open` is a claim about who is in the room, and whether anybody is was settled before the
  // call -- so a `carry` line in a meeting with no open thread in it is demoted rather than shown.
  // The one-to-one with Dimitri came back carrying "I owe Priya the rollback doc", which is a true
  // sentence and a fine thing to tell Dimitri, labelled as though Priya were sitting there. The
  // model is asked for the judgment and not for the lookup, here as everywhere else in this file.
  const demote = inRoom.length === 0;
  return {
    meeting,
    opener: parsed.opener.trim(),
    lines: parsed.lines
      .map((l) => ({ kind: demote && l.kind === "carry" ? ("say" as PrepKind) : l.kind, text: l.text.trim() }))
      .filter((l) => l.text),
  };
}

/** Every meeting the day mentioned, one call each, in the order they were said.
 *
 *  Sequentially on purpose: each call spawns `llama-cli`, which loads the whole model into memory,
 *  and two of those at once on this machine is not twice as fast, it is swap. */
export async function prepareMeetings(chat: ChatProvider, meetings: string[], threads: Thread[], today: Debriefed | null): Promise<MeetingPrep[]> {
  const out: MeetingPrep[] = [];
  for (const meeting of meetings) out.push(await prepareMeeting(chat, meeting, threads, today));
  return out;
}
