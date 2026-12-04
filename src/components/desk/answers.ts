import type { ProposalKind } from "@/db/enums";

/**
 * What the primary button says, per kind, in the words of its consequence.
 *
 * Never "Accept". A button labelled for the mechanism rather than the outcome makes the person
 * hold the mapping in their head, and that matters more on a board than it did on a single card:
 * a dozen buttons all reading "Accept" would be a dozen questions you cannot answer at a glance.
 * The server has the authoritative past tense (`decide.ts` returns it for the undo line); this is
 * the same sentence in the imperative.
 *
 * A function of the count, because the design is firm that a proposal must say exactly what
 * accepting will do, and a grouped row reading "Plan it for today" while planning seven things is
 * not that. Kinds that never group ignore the argument.
 */
export const PRIMARY_LABELS: Record<ProposalKind, (count: number) => string> = {
  meeting_unprepared: () => "Start a prep note",
  decision_stale: () => "Reaffirm",
  task_overrun: () => "Re-estimate",
  task_stalled: () => "Take it off the plan",
  task_overdue: (n) => (n === 1 ? "Plan it for today" : `Plan all ${n} for today`),
  prediction_due: () => "Resolve it",
  capture_unfiled: () => "File it",
  commitment_unbooked: () => "Book it",
  commitment_owed: () => "Plan it for today",
  ask_unanswered: () => "Owe it back",
  reply_awaited: () => "Chase it",
};

/** Said once, under the evidence, when the kind has been refused enough to be worth admitting
 * to. Below a third it is noise; above it, it explains why the card is where it is in the list. */
export function dismissNote(rate: number): string | null {
  if (rate < 0.34) return null;
  return rate >= 0.99 ? "You have refused every one of these so far." : `You refuse about ${Math.round(rate * 100)}% of these.`;
}
