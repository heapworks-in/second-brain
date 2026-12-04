import type { ProposalDTO } from "@/lib/dto";
import type { ProposalKind } from "@/db/enums";
import { PRIMARY_LABELS, dismissNote } from "./answers";

/** One of the things an answer covers, carrying the card it came from. */
export interface SheetRow {
  /** Unique on the sheet: a card id and the task id under it. */
  key: string;
  proposalId: number;
  /** The task or item accepting can act on alone, null when the card is indivisible. */
  ref: number | null;
  title: string;
  where: string;
  waitedDays: number;
}

/**
 * One answer, and everything it would do.
 *
 * The unit of the sheet is the answer rather than the card, because the desk's own data says
 * most mornings are the same decision asked twice: two overdue containers both answered "plan
 * these for today", two captures both filed into the same project. Four cards, two sentences,
 * and a press that means what it says.
 */
export interface Answer {
  key: string;
  kind: ProposalKind;
  /** The cards folded into this answer. Accepting the answer accepts all of them. */
  proposalIds: number[];
  rows: SheetRow[];
  /** The evidence, from the cards themselves -- one line, already written by the generator. */
  because: string;
  /** Needs you rather than a press: nothing here can know the answer. */
  asks: boolean;
  /** Where accepting puts things, when it puts them anywhere. */
  destination: string | null;
  /**
   * Where to go and look, and what you already wrote about it -- both only when the answer is a
   * single card. A folded answer covers two projects or two captures and has two origins, and a
   * link that silently picks one of them would be worse than no link.
   */
  origin: { label: string; href: string | null } | null;
  brief: { itemId: number; title: string; excerpt: string } | null;
  /** Said once, when this kind has been refused enough to explain where it sits. */
  refusals: string | null;
}

/** Spelled out, because these sit inside sentences rather than in a column. */
const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
export function word(n: number): string {
  return WORDS[n] ?? String(n);
}

/**
 * The sentence an answer makes, as a function of how many of its rows are still ticked.
 *
 * Two kinds get their own grammar because those two are the ones that group, and a count inside
 * a sentence has to agree with it. Everything else borrows the phrasing the buttons have always
 * used -- `PRIMARY_LABELS` is the house vocabulary and the server's own past tense is built from
 * the same words, so the sheet, the button and the receipt all say the same thing.
 */
export function sentenceFor(answer: Answer, live: number): string {
  switch (answer.kind) {
    case "task_overdue":
      return live === 1 ? "Plan the one overdue task for today." : `Plan the ${word(live)} overdue tasks for today.`;
    case "capture_unfiled": {
      const what = live === 1 ? "one loose capture" : `${word(live)} loose captures`;
      return answer.destination ? `File the ${what} into ${answer.destination}.` : `File the ${what}.`;
    }
    case "prediction_due":
      return answer.rows[0]?.title ?? "Resolve it.";
    default:
      return `${PRIMARY_LABELS[answer.kind](live)}.`;
  }
}

/**
 * The evidence line, which for a folded answer has to be composed rather than borrowed.
 *
 * Two overdue cards each say "oldest due 1 November, nothing set aside today", and printing that
 * twice would be the clutter the sheet exists to remove. So a folded answer says where its rows
 * sit -- six here, four there -- and then the shared evidence once.
 */
export function becauseFor(answer: Answer, live: SheetRow[]): string {
  if (answer.proposalIds.length < 2 || live.length === 0) return answer.because;
  const counts = new Map<string, number>();
  for (const row of live) {
    if (row.where === "") continue;
    counts.set(row.where, (counts.get(row.where) ?? 0) + 1);
  }
  // Only worth saying when the rows are split across places: "one in Inbox" in front of a
  // sentence that already says Inbox is the clutter this line exists to remove.
  if (counts.size < 2) return answer.because;
  const places = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([where, n]) => `${word(n)} in ${where}`);
  if (places.length === 0) return answer.because;
  const list = places.length === 1 ? places[0]! : `${places.slice(0, -1).join(", ")} and ${places[places.length - 1]!}`;
  return `${list[0]!.toUpperCase()}${list.slice(1)}. ${answer.because}`;
}

/**
 * Fold the open cards into answers.
 *
 * Only two kinds fold, and they fold on the thing that makes them the same answer: every overdue
 * card is "plan these for today" whichever container it came from, and captures fold per
 * destination because filing into two different projects is two different decisions. Everything
 * else is one card, one answer -- grouping those would be the kind of cleverness that makes a
 * press mean something other than what it says.
 *
 * Order is the ranker's, by the best-ranked card in each answer: the sheet is read top to bottom
 * and the worst consequence belongs first.
 */
export function toAnswers(list: ProposalDTO[]): Answer[] {
  const byKey = new Map<string, { answer: Answer; rank: number }>();

  for (const p of list) {
    const key =
      p.kind === "task_overdue" ? "task_overdue" : p.kind === "capture_unfiled" ? `capture_unfiled:${p.destination ?? ""}` : `${p.kind}:${p.id}`;
    const existing = byKey.get(key);
    const rows: SheetRow[] = p.rows.map((r, i) => ({
      key: `${p.id}:${r.ref ?? i}`,
      proposalId: p.id,
      ref: r.ref,
      title: r.title,
      where: r.where,
      waitedDays: r.waitedDays,
    }));
    if (existing) {
      existing.answer.proposalIds.push(p.id);
      existing.answer.rows.push(...rows);
      existing.rank = Math.max(existing.rank, p.rank);
      // Two cards, two origins and two briefs: neither can be shown without choosing one.
      existing.answer.origin = null;
      existing.answer.brief = null;
      continue;
    }
    byKey.set(key, {
      rank: p.rank,
      answer: {
        key,
        kind: p.kind,
        proposalIds: [p.id],
        rows,
        because: p.detail,
        // A prediction asks what happened in a world this cannot see. Resolving it is the one
        // thing on the desk that is not a draft waiting for a press.
        asks: p.kind === "prediction_due",
        destination: p.destination,
        origin: p.origin,
        brief: p.brief,
        refusals: dismissNote(p.dismissRate),
      },
    });
  }

  return [...byKey.values()].sort((a, b) => b.rank - a.rank).map((e) => e.answer);
}
