import { getDb } from "@/db/client";
import { Crumb } from "@/components/shell/crumb";
import { DeskPage } from "@/components/desk/desk-page";
import { deskPayload } from "@/domain/desk";
import { collectInsights } from "@/domain/insights";
import { lastUnanswered } from "@/domain/plan";
import { localDay } from "@/domain/activity";

export const dynamic = "force-dynamic";

/**
 * The desk, assembled on the server so the first card is already there rather than arriving
 * after a spinner — the whole point is that it can be worked the moment it is open.
 *
 * Insights are read here too, and on purpose rather than on a page of their own: they are facts
 * about why the queue looks the way it does -- a calendar with no meetings in it is why no meeting
 * is ever prepared -- and a fact on a second page is a fact nobody reads. Computed, never stored,
 * so this costs the same handful of counts whether or not anything comes back.
 *
 * `?p=<id>` puts one named proposal first, so a link from Home (and, later, a notification) can
 * hand over a single decision without the queue. It reorders rather than filters: answering it
 * should leave you on the desk with the rest, not at a dead end.
 */
export default async function Desk({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const { p } = await searchParams;
  const now = new Date();
  const db = getDb();
  const desk = deskPayload(db, now);
  const insights = collectInsights(db, now);
  // The question the app has never asked, and the one that makes every count below it true.
  const today = localDay(now.toISOString());
  const review = lastUnanswered(db, today);
  const wanted = Number(p);
  if (Number.isInteger(wanted)) {
    const i = desk.proposals.findIndex((proposal) => proposal.id === wanted);
    if (i > 0) desk.proposals = [desk.proposals[i], ...desk.proposals.filter((_, j) => j !== i)];
  }
  return (
    <>
      <Crumb title="Desk" />
      <DeskPage initial={desk} insights={insights} review={review} today={today} />
    </>
  );
}
