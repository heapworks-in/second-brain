import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db/client";
import { localDay } from "@/domain/activity";
import { answerPlan, lastUnanswered, unanswerPlan } from "@/domain/plan";
import { crossSite, errorResponse, forbidden } from "@/lib/api";

export const dynamic = "force-dynamic";

const Body = z.object({ date: z.string().min(1), done: z.array(z.number().int().positive()).max(200) }).strict();
const Undo = z.object({ date: z.string().min(1), completed: z.array(z.number().int().positive()).max(200) }).strict();

/** The day still waiting to be looked back on, if there is one. */
export async function GET(): Promise<Response> {
  try {
    const db = getDb();
    return NextResponse.json({ review: lastUnanswered(db, localDay(new Date().toISOString())) });
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Answer for a day. The reply carries the next unanswered day, so clearing a short backlog is
 * one press per day rather than a reload between each.
 */
export async function POST(req: Request): Promise<Response> {
  try {
    if (crossSite(req)) return forbidden();
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 });

    const db = getDb();
    const now = new Date();
    const { completed } = answerPlan(db, parsed.data.date, parsed.data.done, now);
    return NextResponse.json({ completed, review: lastUnanswered(db, localDay(now.toISOString())) });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Put the answer back, while the line offering it is still on screen. */
export async function DELETE(req: Request): Promise<Response> {
  try {
    if (crossSite(req)) return forbidden();
    const parsed = Undo.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 });

    const db = getDb();
    unanswerPlan(db, parsed.data.date, parsed.data.completed);
    return NextResponse.json({ review: lastUnanswered(db, localDay(new Date().toISOString())) });
  } catch (err) {
    return errorResponse(err);
  }
}
