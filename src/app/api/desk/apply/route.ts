import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db/client";
import { deskPayload, decideProposal, DeskError } from "@/domain/desk";
import { errorResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

const Body = z.object({
  /** One entry per card, with the rows still ticked under it. An absent `only` accepts the lot. */
  accept: z
    .array(
      z.object({
        id: z.number().int().positive(),
        only: z.array(z.number().int().positive()).optional(),
      }),
    )
    .min(1)
    .max(200),
});

/**
 * One press, every answer on the sheet.
 *
 * A sheet whose press meant twelve requests would be a sheet that could half-succeed in twelve
 * ways, and a page that then has to explain which. This commits each card in turn and reports
 * what went through and what did not, so the line underneath can be the truth either way.
 *
 * Not a transaction: each card's commit has its own undo, already held per card, and a single
 * failure mid-list must not reverse the nine that worked -- they are the nine you asked for.
 */
export async function POST(req: Request): Promise<Response> {
  try {
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 });

    const db = getDb();
    const now = new Date();
    const applied: { id: number; label: string }[] = [];
    const failed: { id: number; error: string }[] = [];

    for (const card of parsed.data.accept) {
      try {
        const decided = decideProposal(db, card.id, "accept", now, { only: card.only });
        applied.push({ id: card.id, label: decided.label });
      } catch (err) {
        failed.push({ id: card.id, error: err instanceof DeskError ? err.message : "That did not go through" });
      }
    }

    return NextResponse.json({ applied, failed, desk: deskPayload(db, now) });
  } catch (err) {
    return errorResponse(err);
  }
}
