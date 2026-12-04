import type { DB } from "@/db/client";
import { enqueueJob } from "@/jobs/queue";
import { collectDrafts, type Probe } from "./generators";
import { reconcileProposals, type ReconcileResult } from "./reconcile";
import { sweepObservationText } from "@/domain/observations";
import { draftPeople } from "@/domain/people/drafts";

export type SweepResult = ReconcileResult & {
  /** Observations whose raw text the TTL dropped on this pass. */
  forgotten: number;
  /** People drafted from handles this had not seen before. Not proposals: a roster entry is
   *  reference data you correct rather than a decision you press once, so it waits on `/people`
   *  instead of taking a place on the desk. */
  drafted: number;
  /** What every source looked for and found, in the order they ran. */
  probes: Probe[];
  /** The whole sweep, measured rather than guessed at. Single-digit milliseconds on a library
   *  this size, which is the honest reason Refresh shows an account instead of a progress bar. */
  ms: number;
  /** Whether the context lookup went to the queue. The one slow thing a sweep can start -- a
   *  model round trip per new card -- so it is the only part worth showing in flight. */
  briefing: boolean;
};

/**
 * One sweep: ask every generator what it sees, fold the answers into `proposals`.
 *
 * Lives here rather than in the job handler because two things start a sweep -- the quarter-hour
 * interval and the Refresh button -- and they must not be able to do different work. The handler
 * wraps this for the queue's retry and log line; the button calls it directly, because a human
 * who pressed a button is waiting for the answer and handing the work to a worker that polls
 * once a second only means answering before it has happened.
 *
 * The observation TTL rides along rather than running on an interval of its own: it is one
 * UPDATE, it has to happen on a schedule nobody has to remember, and this is already that
 * schedule.
 */
export function sweepDesk(db: DB, now = new Date(), log: (m: string) => void = () => {}): SweepResult {
  const started = Date.now();
  const { drafts, probes } = collectDrafts(db, now, (m) => log(`[desk] ${m}`));
  const result = reconcileProposals(db, drafts, now);
  const forgotten = sweepObservationText(db, now);
  if (forgotten) log(`[desk] dropped the text of ${forgotten} observation(s) past the 14-day TTL`);
  // Drafting rides along for the same reason the TTL does: it has to happen on a schedule nobody
  // has to remember, and it is one grouped query plus an insert per new handle. It must also run
  // before the text TTL has taken everything, which it does -- the evidence a draft carries is
  // counts, dates and channels, none of which the TTL touches.
  const drafted = draftPeople(db, now).length;
  if (drafted) log(`[desk] drafted ${drafted} ${drafted === 1 ? "person" : "people"} from handles seen in a source`);
  if (result.opened || result.expired || result.returned) {
    log(`[desk] ${result.opened} new, ${result.expired} expired, ${result.returned} back from a snooze`);
  }
  // Newly opened cards have nothing attached yet. Queued rather than done here: the sweep is
  // synchronous and runs behind a button press, and looking something up is a model round trip per
  // card. Only when something opened, so an idle desk queues nothing.
  let briefing = false;
  if (result.opened > 0) {
    try {
      enqueueJob(db, "brief_desk", {});
      briefing = true;
    } catch (err) {
      log(`[desk] could not queue the context lookup: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { ...result, forgotten, drafted, probes, briefing, ms: Date.now() - started };
}
