import { describe, it, expect, vi } from "vitest";
import type { ChatProvider } from "@/providers/chat";
import { EmptyDebrief, debriefPrompt, extractDebrief } from "./extract";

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

  it("tells the model what day it is, since a debrief is full of weekdays", () => {
    expect(debriefPrompt("stood up with the team", "2026-11-29")).toContain("Today is 2026-11-29");
  });
});
