import type { DB } from "@/db/client";
import type { ProposalKind } from "@/db/enums";
import type { Generator, ProposalDraft } from "../types";
import { askUnanswered } from "./ask-unanswered";
import { captureUnfiled } from "./capture-unfiled";
import { commitmentOwed } from "./commitment-owed";
import { commitmentUnbooked } from "./commitment-unbooked";
import { decisionStale } from "./decision-stale";
import { meetingUnprepared } from "./meeting-unprepared";
import { predictionDue } from "./prediction-due";
import { replyAwaited } from "./reply-awaited";
import { taskOverrun } from "./task-overrun";
import { taskOverdue } from "./task-overdue";
import { taskStalled } from "./task-stalled";

/**
 * Every source the desk has. Adding one is adding a file and a line here — which is the whole
 * reason the queue exists as a table rather than as a page per kind: notifications, window text
 * and Slack all arrive as entries in this array, not as surfaces of their own.
 */
export const GENERATORS: { name: ProposalKind; run: Generator }[] = [
  { name: "meeting_unprepared", run: meetingUnprepared },
  { name: "commitment_unbooked", run: commitmentUnbooked },
  { name: "commitment_owed", run: commitmentOwed },
  { name: "prediction_due", run: predictionDue },
  { name: "task_overrun", run: taskOverrun },
  { name: "task_stalled", run: taskStalled },
  { name: "task_overdue", run: taskOverdue },
  { name: "capture_unfiled", run: captureUnfiled },
  { name: "decision_stale", run: decisionStale },
  { name: "ask_unanswered", run: askUnanswered },
  { name: "reply_awaited", run: replyAwaited },
];

/**
 * What one source did on one sweep.
 *
 * The sweep used to report four totals and swallow everything underneath them, which made Refresh
 * a button that ran eleven queries across the whole library and said nothing about any of them.
 * This is the account: what each source looked for, what it found, how long it took, and whether
 * it fell over. The totals stay -- they are what changed -- but a zero now has a name beside it,
 * which is the difference between "nothing happened" and "nothing is wrong".
 */
export interface Probe {
  kind: ProposalKind;
  /** Drafts it emitted this sweep. Zero is the common and correct answer. */
  found: number;
  ms: number;
  /** Set when it threw. The sweep carried on without it, so without this the page would show a
   *  confident zero for a source that never actually ran. */
  error?: string;
}

export interface Sweep {
  drafts: ProposalDraft[];
  probes: Probe[];
}

/**
 * Run the lot. One generator throwing must not cost the sweep the other ten: a card missing for
 * a quarter of an hour is a nuisance, a desk that goes blank because one query met data it did
 * not expect is the kind of failure that gets a feature switched off for good.
 */
export function collectDrafts(db: DB, now: Date, log: (m: string) => void = () => {}): Sweep {
  const drafts: ProposalDraft[] = [];
  const probes: Probe[] = [];
  for (const { name, run } of GENERATORS) {
    const started = Date.now();
    try {
      const found = run(db, now);
      drafts.push(...found);
      probes.push({ kind: name, found: found.length, ms: Date.now() - started });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log(`${name} failed: ${message}`);
      probes.push({ kind: name, found: 0, ms: Date.now() - started, error: message });
    }
  }
  return { drafts, probes };
}
