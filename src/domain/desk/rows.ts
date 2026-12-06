import { eq, inArray } from "drizzle-orm";
import type { DB } from "@/db/client";
import { containers, tasks, type Proposal } from "@/db/schema";

const DAY_MS = 86_400_000;

/**
 * One of the things a card actually covers.
 *
 * The desk used to say "4 tasks in Q1 research are overdue" and stop there, which is
 * a count you cannot agree to: every one of those four might be the one you would have kept. So
 * every card now carries its rows, named, and `ref` is the id the payload already holds -- which
 * is what lets a row be unticked and the rest still go through.
 */
export interface DeskRow {
  /** The task or item behind the row, where accepting can act on one without the others. */
  ref: number | null;
  title: string;
  /** The project, inbox or meeting it belongs to. Empty when there is nothing to name. */
  where: string;
  /** How long it has been waiting: past due, unfiled, uncommitted, unstarted. */
  waitedDays: number;
}

function daysSince(iso: string | null, now: Date): number {
  if (!iso) return 0;
  const at = Date.parse(iso);
  return Number.isNaN(at) ? 0 : Math.max(0, Math.floor((now.getTime() - at) / DAY_MS));
}

function payload(p: Proposal): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(p.payload);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * The rows behind every card, in one pass.
 *
 * Only `task_overdue` groups more than one thing per card, so only it needs looking up -- in a
 * single query across every card on the desk rather than one per card, which is the shape this
 * repository's reviews keep catching. Everything else is already one row, and that row is the
 * card's own title and age: honest, free, and the same sentence the card was built from.
 */
export function rowsFor(db: DB, list: Proposal[], now: Date): Map<number, DeskRow[]> {
  const out = new Map<number, DeskRow[]>();

  const overdue = list.filter((p) => p.kind === "task_overdue");
  const wanted = new Map<number, number[]>();
  for (const p of overdue) {
    const pay = payload(p);
    const ids = Array.isArray(pay.taskIds) ? (pay.taskIds as number[]) : typeof pay.taskId === "number" ? [pay.taskId] : [];
    if (ids.length > 0) wanted.set(p.id, ids);
  }

  const allIds = [...new Set([...wanted.values()].flat())];
  if (allIds.length > 0) {
    const rows = db
      .select({ id: tasks.id, title: tasks.title, dueDate: tasks.dueDate, status: tasks.status, where: containers.name })
      .from(tasks)
      .leftJoin(containers, eq(containers.id, tasks.containerId))
      .where(inArray(tasks.id, allIds))
      .all();
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const [proposalId, ids] of wanted) {
      out.set(
        proposalId,
        ids.flatMap((id) => {
          const row = byId.get(id);
          if (!row) return [];
          // A card is a snapshot taken by the last sweep, and a task finished since is no longer
          // something to plan. Until the review band existed nothing was ever finished between
          // sweeps, so this could not arise; now ticking a task off yesterday must not leave the
          // desk offering to plan it for today for the next quarter of an hour.
          if (row.status !== "open") return [];
          return [{ ref: id, title: row.title, where: row.where ?? "", waitedDays: daysSince(row.dueDate, now) }];
        }),
      );
    }
  }

  for (const p of list) {
    if (out.has(p.id)) continue;
    out.set(p.id, [{ ref: null, title: p.title, where: "", waitedDays: daysSince(p.createdAt, now) }]);
  }
  return out;
}

/**
 * Where accepting a card would put the thing it is about.
 *
 * Only the kinds that move something have one, and it comes out of the payload the generator
 * already wrote -- so the sentence on the sheet names the same project the commit will use,
 * rather than a second guess at it.
 */
export function destinationOf(p: Proposal): string | null {
  const pay = payload(p);
  const name = p.kind === "capture_unfiled" ? pay.containerName : undefined;
  return typeof name === "string" && name.length > 0 ? name : null;
}
