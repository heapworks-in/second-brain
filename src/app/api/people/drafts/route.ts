import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { draftPeople, listDrafts } from "@/domain/people/drafts";
import { errorResponse, serializePersonDraft } from "@/lib/api";

export const dynamic = "force-dynamic";

/** The drafts waiting on you. A read is a read: drafting happens on the sweep, or on POST. */
export async function GET(): Promise<Response> {
  try {
    return NextResponse.json({ drafts: listDrafts(getDb()).map(serializePersonDraft) });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Look now, rather than waiting for the next sweep -- what the "Look for people" button does. */
export async function POST(): Promise<Response> {
  try {
    const db = getDb();
    const drafted = draftPeople(db, new Date());
    return NextResponse.json({ drafted: drafted.length, drafts: listDrafts(db).map(serializePersonDraft) });
  } catch (err) {
    return errorResponse(err);
  }
}
