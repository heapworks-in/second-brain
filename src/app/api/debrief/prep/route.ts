import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db/client";
import { Extracted } from "@/domain/debrief/extract";
import { prepareMeetings } from "@/domain/debrief/prep";
import { getDebrief, openThreads, savePrep } from "@/domain/debrief/store";
import { getChatProvider } from "@/providers/chat";
import { crossSite, errorResponse, forbidden } from "@/lib/api";

export const dynamic = "force-dynamic";

const Which = z.object({ debriefId: z.number().int().positive() });

/**
 * The second pass: a briefing for each meeting the day said was still ahead.
 *
 * Its own call, after the day has already been answered, because it is the slow half and the
 * person is sitting there. The drafts land in eighteen seconds and they can start reading; the
 * briefings arrive underneath a few seconds later, by which time they are no longer watching.
 *
 * Takes an id rather than the meetings themselves. The row is the thing being prepared for and
 * the thing the briefing is stored on, so a client that posted its own list could write a
 * briefing for a meeting no debrief ever mentioned.
 */
export async function POST(req: Request): Promise<Response> {
  try {
    if (crossSite(req)) return forbidden();
    const parsed = Which.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 });

    const db = getDb();
    const row = getDebrief(db, parsed.data.debriefId);
    if (!row) return NextResponse.json({ error: "No such debrief" }, { status: 404 });
    const debriefed = Extracted.parse(JSON.parse(row.result));
    if (debriefed.upcoming.length === 0) return NextResponse.json({ meetings: [] });

    const chat = await getChatProvider();
    if (!chat) return NextResponse.json({ error: "No local model is answering" }, { status: 503 });
    // The threads as they stood before this debrief was written would be the honest cutoff, but
    // the row is already stored by now, so these include today -- which is what you want walking
    // into the room: what is open as of tonight.
    const meetings = await prepareMeetings(chat, debriefed.upcoming, openThreads(db, new Date(row.at)), {
      ...debriefed,
      items: debriefed.items.map((i) => ({ ...i, times: 1, since: null })),
    });
    savePrep(db, row.id, meetings);
    return NextResponse.json({ meetings });
  } catch (err) {
    return errorResponse(err);
  }
}
