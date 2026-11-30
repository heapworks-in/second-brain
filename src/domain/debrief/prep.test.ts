import { describe, it, expect, vi } from "vitest";
import type { ChatProvider } from "@/providers/chat";
import type { Debriefed } from "./extract";
import type { Thread } from "./store";
import { prepPrompt, prepareMeeting, prepareMeetings, threadsFor } from "./prep";

/** Answers each call in turn, and repeats the last answer once it runs out. */
function chatReturning(...values: unknown[]): ChatProvider {
  let i = 0;
  return { structured: vi.fn(async () => values[Math.min(i++, values.length - 1)]) } as unknown as ChatProvider;
}

const ORR = "ORR review at ten tomorrow with Sam and Priya";

const SAM: Thread = {
  person: "Sam",
  kind: "waiting",
  mentions: [{ at: "2026-11-24T18:00:00.000Z", what: "ORR sign off", by: null }],
};
/** Sam, with a deadline on the mention -- the shape that produced the attribution. */
const SAM_DATED: Thread = {
  person: "Sam",
  kind: "waiting",
  mentions: [{ at: "2026-11-24T18:00:00.000Z", what: "ORR sign off", by: "Friday" }],
};
const DIMITRI: Thread = {
  person: "Dimitri",
  kind: "owed",
  mentions: [{ at: "2026-11-25T18:00:00.000Z", what: "the capacity numbers", by: null }],
};

const TODAY: Debriefed = {
  update: "",
  settled: [],
  upcoming: [ORR],
  items: [
    { kind: "owed", what: "rollback doc", person: "Priya", by: "Thursday", draft: "Sending it Thursday.", times: 1, since: null },
    { kind: "did", what: "shipped the migration", person: null, by: null, draft: "", times: 1, since: null },
  ],
};

describe("threadsFor", () => {
  /** Matched here rather than by the model: the name is the stable thing, and a model asked to do
   *  the retrieval and the judgment does the retrieval badly. */
  it("takes only the threads with somebody who will be in the room", () => {
    expect(threadsFor(ORR, [SAM, DIMITRI])).toEqual([SAM]);
  });

  it("matches a name however it was capitalised", () => {
    expect(threadsFor("orr review with sam", [SAM])).toEqual([SAM]);
  });

  /** "Sam" is in "Samantha" and in "the same review", and neither is Sam. */
  it("will not find a name inside another word", () => {
    expect(threadsFor("review with Samantha about the same thing", [SAM])).toEqual([]);
  });

  it("brings nothing to a meeting nobody was named in, rather than everything", () => {
    expect(threadsFor("weekly planning, 9am", [SAM, DIMITRI])).toEqual([]);
  });
});

describe("prepPrompt", () => {
  it("puts the meeting, the room and the open threads in front of the model", () => {
    const prompt = prepPrompt(ORR, [SAM], TODAY);
    expect(prompt).toContain("The meeting: ORR review at ten tomorrow with Sam and Priya");
    expect(prompt).toContain("Open with people in this room:");
    expect(prompt).not.toContain("Still open from earlier days");
  });

  /** What got done and what was decided is the day's own record and says nothing about walking
   *  into a room tomorrow. */
  it("carries only what today left owing, not what it finished", () => {
    const prompt = prepPrompt(ORR, [], TODAY);
    expect(prompt).toContain("rollback doc");
    expect(prompt).not.toContain("shipped the migration");
  });

  /** Without the direction said out loud the model guesses, which is a fifty-fifty on whether you
   *  walk in chasing somebody for the thing you owe them. It got this wrong on the first real run. */
  it("says which way round each open thing is", () => {
    expect(prepPrompt(ORR, [], TODAY)).toContain("you owe Priya: rollback doc — due Thursday");
  });

  /** A bare date after a dash is a phrase the model names for itself, and what it reached for was
   *  a tense: a one-to-one came back "the ORR sign off, which was due last Friday" for a Friday
   *  that was still ahead. Labelled the same way the thread block labels it, there is nothing left
   *  to name. */
  it("calls the due phrase due, in both halves of the prompt", () => {
    const prompt = prepPrompt(ORR, [SAM_DATED], TODAY);
    expect(prompt).toContain("due Thursday");
    expect(prompt).toContain("(due Friday)");
    expect(prompt).not.toMatch(/\bsaid\b/);
  });

  /** `Open` says somebody in this room already owes you something, or you them. In a room with no
   *  open thread in it that is simply false, whatever the model labelled the line -- the one-to-one
   *  with Dimitri came back carrying "I owe Priya the rollback doc", a true sentence shown as
   *  though Priya were sitting there. Who is in the room is a lookup, and it is already done. */
  it("will not mark a line Open in a room with nobody open in it", async () => {
    const chat = chatReturning({ opener: "Hi Dimitri.", lines: [{ kind: "carry", text: "I owe Priya the rollback doc." }, { kind: "ask", text: "Anything else?" }] });
    const out = await prepareMeeting(chat, "one to one with Dimitri at two", [SAM], TODAY);
    expect(out.lines.map((l) => l.kind)).toEqual(["say", "ask"]);
  });

  /** The same line in a room Sam is in keeps its label, because there it is true. */
  it("keeps Open where the room really has an open thread", async () => {
    const chat = chatReturning({ opener: "", lines: [{ kind: "carry", text: "Sam, still waiting on the ORR sign off." }] });
    const out = await prepareMeeting(chat, ORR, [SAM], TODAY);
    expect(out.lines[0].kind).toBe("carry");
  });

  /** Handed one undifferentiated pile, the model wrote a one-to-one with Dimitri a briefing about
   *  what Sam and Priya owed -- neither of whom was in that room. */
  it("keeps the room apart from where you stand generally", () => {
    const prompt = prepPrompt("one to one with Dimitri at two", [], TODAY);
    expect(prompt).toContain("not things this room owes you");
    expect(prompt).not.toContain("Open with people in this room");
  });

  it("says nothing about a day that is not there", () => {
    expect(prepPrompt(ORR, [], null)).not.toContain("Left owing");
  });
});

describe("prepareMeeting", () => {
  it("keeps the meeting as said and attaches what was written for it", async () => {
    const chat = chatReturning({
      opener: "  We are here to get the ORR signed off.  ",
      lines: [
        { kind: "carry", text: " Sam has owed you the ORR sign-off since the 24th " },
        { kind: "ask", text: "  " },
      ],
    });
    const out = await prepareMeeting(chat, ORR, [SAM], TODAY);
    expect(out.meeting).toBe(ORR);
    expect(out.opener).toBe("We are here to get the ORR signed off.");
    // An empty line is the model filling a field because the field is there.
    expect(out.lines).toEqual([{ kind: "carry", text: "Sam has owed you the ORR sign-off since the 24th" }]);
  });

  /** One call per meeting, not one for the lot: a 7B model handed a nested array of objects each
   *  carrying their own arrays returns something that parses and is wrong. */
  it("spends one call per meeting", async () => {
    const chat = chatReturning({ opener: "a", lines: [] });
    await prepareMeetings(chat, [ORR, "one to one with Dimitri at two"], [SAM], TODAY);
    expect(chat.structured).toHaveBeenCalledTimes(2);
  });

  it("spends nothing on a day with nothing ahead", async () => {
    const chat = chatReturning({ opener: "a", lines: [] });
    expect(await prepareMeetings(chat, [], [], null)).toEqual([]);
    expect(chat.structured).not.toHaveBeenCalled();
  });
});
