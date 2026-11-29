import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db/client";
import { EmptyDebrief, extractDebrief } from "@/domain/debrief/extract";
import { latestPrep, openThreads, recordDebrief } from "@/domain/debrief/store";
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

/** What earlier days left open. The page asks before anything is typed, because memory that only
 *  shows up inside a draft is memory nobody can check -- and the list is also the reminder of what
 *  is worth mentioning tonight. */
export async function GET(): Promise<Response> {
  try {
    const db = getDb();
    // The briefings come back too: at nine in the morning this page is not an input at all, it is
    // the thing you read on the way to the room.
    return NextResponse.json({ threads: openThreads(db), prep: latestPrep(db) });
  } catch (err) {
    return errorResponse(err);
  }
}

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
    const db = getDb();
    const now = new Date();
    // What earlier days left open goes in with the account. Without it every debrief is read cold,
    // and the fourth chase for the same sign-off reads exactly like the first.
    const debriefed = await extractDebrief(chat, parsed.data.account, now, openThreads(db, now));
    // Stored after the read, not before: a debrief that could not be read is not a day's record,
    // and a row carrying no items would still be remembered as a day on which nothing was owed.
    const row = recordDebrief(db, { account: parsed.data.account, result: debriefed, now });
    // The id goes back so the page can ask for the briefings as a second pass, which is the slow
    // half and has no business holding up the drafts.
    return NextResponse.json({ ...debriefed, debriefId: row.id });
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
