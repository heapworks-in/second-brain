import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db/client";
import { EmptyDebrief, extractDebrief } from "@/domain/debrief/extract";
import { createTask } from "@/domain/tasks";
import { findOrCreateActor } from "@/domain/people";
import { getChatProvider } from "@/providers/chat";
import { crossSite, errorResponse, forbidden } from "@/lib/api";

export const dynamic = "force-dynamic";

const Account = z.object({ account: z.string().min(1).max(20000) });
const Keep = z.object({
  what: z.string().min(1).max(500),
  person: z.string().max(200).nullable().default(null),
  notes: z.string().max(4000).default(""),
  /** `owed` makes a task somebody is waiting on; everything else is plain work of mine. */
  owed: z.boolean().default(false),
});

/**
 * Hand over a day; get back the work it left, with the messages written.
 *
 * Synchronous rather than queued, unlike every other model call here. A debrief is typed by
 * somebody sitting there waiting for it -- queueing it would answer before the work existed and
 * leave them watching an empty page, which is the exact mistake the desk's Refresh button spent
 * a year making.
 */
export async function POST(req: Request): Promise<Response> {
  try {
    if (crossSite(req)) return forbidden();
    const parsed = Account.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 });
    const chat = await getChatProvider();
    if (!chat) return NextResponse.json({ error: "No local model is answering, so there is nothing to read the day with" }, { status: 503 });
    const debriefed = await extractDebrief(chat, parsed.data.account, new Date());
    return NextResponse.json(debriefed);
  } catch (err) {
    if (err instanceof EmptyDebrief) return NextResponse.json({ error: err.message }, { status: 400 });
    return errorResponse(err);
  }
}

/**
 * Keep one line of a debrief, as a task.
 *
 * One at a time and only on a press, because the whole point of this surface is that nothing it
 * produced is trusted until a person has read it: a model that misheard "Priya asked about the
 * rollback" as a commitment must not be able to put an obligation on somebody's list by itself.
 */
export async function PUT(req: Request): Promise<Response> {
  try {
    if (crossSite(req)) return forbidden();
    const parsed = Keep.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 });
    const db = getDb();
    const { what, person, notes, owed } = parsed.data;
    // A requester is what makes a task something somebody is waiting on rather than a note to
    // self -- and `commitment_owed` on the desk reads exactly this field.
    const requesterPersonId = owed && person ? findOrCreateActor(db, person, null).person.id : undefined;
    const task = createTask(db, { title: what, notes: notes || undefined, requesterPersonId });
    return NextResponse.json({ task });
  } catch (err) {
    return errorResponse(err);
  }
}
