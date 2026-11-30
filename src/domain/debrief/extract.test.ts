import { describe, it, expect, vi } from "vitest";
import type { ChatProvider } from "@/providers/chat";
import { EmptyDebrief, debriefPrompt, extractDebrief, threadsBlock } from "./extract";
import type { Thread } from "./store";

const NOW = new Date("2026-11-29T18:00:00.000Z");

function chatReturning(value: unknown): ChatProvider {
  return { structured: vi.fn(async () => value) } as unknown as ChatProvider;
}

describe("extractDebrief", () => {
  it("keeps the written message for the kinds somebody is waiting on", async () => {
    const chat = chatReturning({
      items: [
        { kind: "owed", what: "send the rollback doc", person: "Priya", by: "Thursday", draft: "I'll have the rollback doc to you Thursday." },
        { kind: "waiting", what: "ORR sign-off", person: "Sam", by: null, draft: "Any word on the ORR sign-off?" },
      ],
      update: "Rollback doc is drafted. Waiting on ORR sign-off.",
    });
    const out = await extractDebrief(chat, "told priya i'd send the rollback doc thursday", NOW);
    expect(out.items[0].draft).toBe("I'll have the rollback doc to you Thursday.");
    expect(out.items[1].draft).toBe("Any word on the ORR sign-off?");
    expect(out.update).toBe("Rollback doc is drafted. Waiting on ORR sign-off.");
  });

  /** A message with no recipient is something to read, puzzle over, and not send. */
  it("drops a draft on a kind nobody is waiting on", async () => {
    const chat = chatReturning({
      items: [{ kind: "did", what: "shipped the migration", person: null, by: null, draft: "Hi team, I shipped it!" }],
      update: "Migration shipped.",
    });
    const out = await extractDebrief(chat, "shipped the migration", NOW);
    expect(out.items[0].draft).toBe("");
  });

  it("drops an item with nothing in it rather than showing an empty row", async () => {
    const chat = chatReturning({ items: [{ kind: "did", what: "   ", person: null, by: null, draft: "" }], update: "" });
    expect((await extractDebrief(chat, "nothing much", NOW)).items).toEqual([]);
  });

  it("refuses an empty account without spending a model call", async () => {
    const chat = chatReturning({ items: [], update: "" });
    await expect(extractDebrief(chat, "   ", NOW)).rejects.toBeInstanceOf(EmptyDebrief);
    expect(chat.structured).not.toHaveBeenCalled();
  });

  /** The due phrase is left as it was said. Resolving "Thursday" to a date here would put a
   *  silently wrong one on a task; the accept step asks. */
  it("keeps the due phrase as spoken rather than guessing a date", async () => {
    const chat = chatReturning({
      items: [{ kind: "owed", what: "the doc", person: "Priya", by: "end of week", draft: "Sending it by Friday." }],
      update: "",
    });
    expect((await extractDebrief(chat, "doc for priya end of week", NOW)).items[0].by).toBe("end of week");
  });

  /** A grammar that dropped the null half of a nullable field left the model nothing to say
   *  "nobody was named" with, so it wrote the word. Fixed in the grammar; refused here too,
   *  because `"null"` is truthy and `person` is what becomes a row in the people table. */
  it("refuses the word null in the fields that can be nothing", async () => {
    const chat = chatReturning({
      items: [{ kind: "waiting", what: "ORR sign off", person: "null", by: "null", draft: "null" }],
      update: "",
    });
    const item = (await extractDebrief(chat, "waiting on the sign off", NOW)).items[0];
    expect(item.person).toBeNull();
    expect(item.by).toBeNull();
    expect(item.draft).toBe("");
  });

  it("tells the model what day it is, since a debrief is full of weekdays", () => {
    expect(debriefPrompt("stood up with the team", "2026-11-29")).toContain("Today is 2026-11-29");
  });
});

const SAM: Thread = {
  person: "Sam",
  kind: "waiting",
  mentions: [
    { at: "2026-11-24T18:00:00.000Z", what: "ORR sign off", by: null },
    { at: "2026-11-26T18:00:00.000Z", what: "still no ORR", by: "Friday" },
  ],
};

describe("what earlier debriefs add", () => {
  it("puts the open threads in front of the model, with dates rather than arithmetic", () => {
    const block = threadsBlock([SAM]);
    expect(block).toContain("Sam — you are waiting on them, first raised 2026-11-24, in 2 earlier debrief(s)");
    expect(block).toContain("2026-11-26: still no ORR (due Friday)");
    expect(debriefPrompt("nothing from sam again", "2026-11-29", [SAM])).toContain("Still open from earlier days");
  });

  /** The deadline is labelled `due`, never `said`. Labelled "said" it was the only verb on the
   *  line and the thread's person was its nearest subject, so a briefing came back with "the ORR
   *  sign-off which you said would be ready Friday" about a Friday that was the freeze. `by` is
   *  the debrief's own due phrase; nothing anywhere records who promised what. */
  it("gives the due phrase no speaker, since it never had one", () => {
    const block = threadsBlock([SAM]);
    expect(block).toContain("(due Friday)");
    expect(block).not.toMatch(/\bsaid\b/);
  });

  it("says nothing at all when there is nothing open", () => {
    expect(threadsBlock([])).toBe("");
    expect(debriefPrompt("a quiet day", "2026-11-29")).not.toContain("Still open");
  });

  /** Counted over the rows, not asked of the model: "the third time" is arithmetic, and a model
   *  that guesses it guesses high -- which is the number a person would then repeat to a colleague. */
  it("counts the times a thread has come up, today included", async () => {
    const chat = chatReturning({
      items: [{ kind: "waiting", what: "ORR sign off", person: "sam", by: null, draft: "Any word on the ORR sign-off?" }],
      update: "",
      settled: [],
    });
    const out = await extractDebrief(chat, "still waiting on sam", NOW, [SAM]);
    expect(out.items[0].times).toBe(3);
    expect(out.items[0].since).toBe("2026-11-24");
  });

  it("calls a thread nobody has raised before new", async () => {
    const chat = chatReturning({ items: [{ kind: "owed", what: "the doc", person: "Priya", by: null, draft: "Sending it." }], update: "" });
    const out = await extractDebrief(chat, "told priya", NOW, [SAM]);
    expect(out.items[0]).toMatchObject({ times: 1, since: null });
  });

  /** The two directions are two different messages, so being owed something by Sam is not the
   *  same thread as owing Sam something. */
  it("does not count a thread against the other direction", async () => {
    const chat = chatReturning({ items: [{ kind: "owed", what: "the ORR doc", person: "Sam", by: null, draft: "Sending it." }], update: "" });
    expect((await extractDebrief(chat, "i owe sam the doc now", NOW, [SAM])).items[0].times).toBe(1);
  });

  /** Settling a name is what makes tomorrow stop chasing it, so a model that says both things at
   *  once -- "still nothing from sam" read as a `waiting` item *and* Sam in `settled`, which is
   *  what the smaller model did on a real run -- resolves towards still-open. Nothing here needs
   *  judgment: a name in both lists is a name in both lists. */
  it("will not let a day settle somebody it also says is still open", async () => {
    const chat = chatReturning({
      items: [{ kind: "waiting", what: "ORR sign off", person: "Sam", by: null, draft: "Any word?" }],
      update: "",
      settled: ["Sam", "Priya"],
    });
    expect((await extractDebrief(chat, "still nothing from sam", NOW, [SAM])).settled).toEqual(["Priya"]);
  });

  it("keeps the names the day settled, so tomorrow stops chasing them", async () => {
    const chat = chatReturning({ items: [], update: "Signed off.", settled: [" Sam ", ""] });
    expect((await extractDebrief(chat, "sam signed off", NOW, [SAM])).settled).toEqual(["Sam"]);
  });
});
