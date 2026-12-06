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
  /** The one place every row of this answer sits, empty when the kind has no place to name.
   * Folding never crosses it, so a single name is always the truth. */
  where: string;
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
 * Whether the rows are named under the sentence, or the sentence is already the row.
 *
 * Only the two kinds that count things need a list: "Plan the six overdue tasks" is a number
 * nobody can agree to without seeing the six. Everything else is one thing, and its sentence
 * names that thing -- so listing it underneath as a one-item list with its own tick printed the
 * same line twice under a heading that said neither.
 */
export function listsRows(answer: Answer): boolean {
  return answer.kind === "task_overdue" || answer.kind === "capture_unfiled";
}

/**
 * The sentence an answer makes, as a function of how many of its rows are still ticked.
 *
 * The two counting kinds get their own grammar, because a count inside a sentence has to agree
 * with it and has to say where it counted. Every other kind names the one thing it is about and
 * leaves the verb to its button: "Take it off the plan" over a row reading "Identify all
 * Work-streams in FO" is a heading that says nothing and a button that says it twice.
 * `PRIMARY_LABELS` is still the house vocabulary -- it just lives on the buttons now, where the
 * server's own past tense is built from the same words.
 */
export function sentenceFor(answer: Answer, live: number): string {
  switch (answer.kind) {
    case "task_overdue": {
      const what = live === 1 ? "the one overdue task" : `the ${word(live)} overdue tasks`;
      return answer.where === "" ? `Plan ${what} for today.` : `Plan ${what} in ${answer.where} for today.`;
    }
    case "capture_unfiled": {
      const what = live === 1 ? "one loose capture" : `${word(live)} loose captures`;
      return answer.destination ? `File the ${what} into ${answer.destination}.` : `File the ${what}.`;
    }
    default:
      return answer.rows[0]?.title ?? `${PRIMARY_LABELS[answer.kind](live)}.`;
  }
}

/**
 * Fold the open cards into answers.
 *
 * Only two kinds fold, and both fold within one place rather than across places: overdue tasks
 * per project, captures per destination. Two projects are two decisions and so are two
 * destinations -- "plan these ten for today" spanning a lab build and a career plan is a press
 * nobody can mean. Everything else is one card, one answer -- grouping those would be the kind
 * of cleverness that makes a press mean something other than what it says.
 *
 * Order is the ranker's, by the best-ranked card in each answer: the sheet is read top to bottom
 * and the worst consequence belongs first.
 */
export function toAnswers(list: ProposalDTO[]): Answer[] {
  const byKey = new Map<string, { answer: Answer; rank: number }>();

  for (const p of list) {
    const where = p.rows[0]?.where ?? "";
    const key =
      p.kind === "task_overdue"
        ? // Per project, which is how the generator drew the cards in the first place: a container
          // is the honest cause of its tasks being late, and folding two of them back together
          // made one press plan ten tasks across two projects for today. A task with no container
          // has no cause to name and so never folds, for the same reason the generator says.
          `task_overdue:${where || p.id}`
        : p.kind === "capture_unfiled"
          ? `capture_unfiled:${p.destination ?? ""}`
          : `${p.kind}:${p.id}`;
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
        where,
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
