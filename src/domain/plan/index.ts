import { and, asc, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import type { DB } from "@/db/client";
import { containers, dailyPlanEntries, tasks, type Task } from "@/db/schema";
import { blocksByTask, clearBlocks } from "@/domain/blocks";
import { addDays } from "@/domain/activity";
import { completeTask, getTask, reopenTask, requireMine } from "@/domain/tasks";
import { nowIso } from "@/lib/time";

/** A task as it sits on one day's plan: the task's own row, with the plan entry's id and the
 * plan's order rather than the task's order inside its container. */
export type PlanTask = Task & { planId: number; sortOrder: number };

function entryId(db: DB, date: string, taskId: number): number | undefined {
  return db
    .select({ id: dailyPlanEntries.id })
    .from(dailyPlanEntries)
    .where(and(eq(dailyPlanEntries.date, date), eq(dailyPlanEntries.taskId, taskId)))
    .get()?.id;
}

function nextSortOrder(db: DB, date: string): number {
  const row = db
    .select({ max: sql<number | null>`max(${dailyPlanEntries.sortOrder})` })
    .from(dailyPlanEntries)
    .where(eq(dailyPlanEntries.date, date))
    .get();
  return row?.max == null ? 0 : Number(row.max) + 1;
}

export function listPlan(db: DB, date: string): PlanTask[] {
  return db
    .select({ task: tasks, planId: dailyPlanEntries.id, sortOrder: dailyPlanEntries.sortOrder })
    .from(dailyPlanEntries)
    .innerJoin(tasks, eq(tasks.id, dailyPlanEntries.taskId))
    .where(eq(dailyPlanEntries.date, date))
    .orderBy(asc(dailyPlanEntries.sortOrder), asc(dailyPlanEntries.id))
    .all()
    .map((row) => ({ ...row.task, planId: row.planId, sortOrder: row.sortOrder }));
}

/** Appends the task at the end of that day's plan. Planning it twice is not an error and does
 * not move it: the unique index on date+task is the plan's identity, not a clash to report. */
export function addToPlan(db: DB, date: string, taskId: number): void {
  // `requireMine`, not `getTask`: a plan entry for work somebody else owns makes the capacity
  // line lie about a day I was never going to spend on it.
  requireMine(db, taskId);
  if (entryId(db, date, taskId) !== undefined) return;
  db.insert(dailyPlanEntries).values({ date, taskId, sortOrder: nextSortOrder(db, date), createdAt: nowIso() }).run();
}

/** Takes the task off that day's plan and off the timeline with it: its sessions belonged to the
 * plan it is leaving. Only sessions on `date` go: the same task can sit on several days, and
 * leaving Monday must not take the hours it holds on Tuesday. A task that was never on the plan
 * is a no-op, so an undo can be replayed safely. */
export function removeFromPlan(db: DB, date: string, taskId: number): void {
  // One transaction for the pair: a plan entry that has gone while its sessions stayed would
  // leave hours blocked for a task the day no longer carries.
  db.transaction(() => {
    const removed = db.delete(dailyPlanEntries).where(and(eq(dailyPlanEntries.date, date), eq(dailyPlanEntries.taskId, taskId))).run().changes;
    if (removed > 0) clearBlocks(db, taskId, date);
  });
}

/** Listed ids take positions 0..n-1 in order; the day's other entries follow in their current order. */
export function reorderPlan(db: DB, date: string, taskIds: number[]): PlanTask[] {
  const current = listPlan(db, date);
  const byId = new Map(current.map((t) => [t.id, t]));
  const listed = taskIds.map((id) => byId.get(id)).filter((t): t is PlanTask => !!t);
  const listedIds = new Set(listed.map((t) => t.id));
  const ordered = [...listed, ...current.filter((t) => !listedIds.has(t.id))];
  db.transaction((tx) => {
    ordered.forEach((t, i) => tx.update(dailyPlanEntries).set({ sortOrder: i }).where(eq(dailyPlanEntries.id, t.planId)).run());
  });
  return listPlan(db, date);
}

/** The still-open tasks on that day's plan, in plan order. Done and dropped tasks are finished
 * with, so neither carries over. */
export function unfinished(db: DB, date: string): Task[] {
  return listPlan(db, date).filter((t) => t.status === "open");
}

/** Adds every unfinished task of `from` to `to`, returning how many landed there. A task already
 * on `to` is left where it is and is not counted. A carried task loses the sessions it held on
 * `from`: they were placed on the day it is leaving, and the new day has its own hours. Sessions
 * on any other day are none of this day's business and stay where they are. */
export function carryOver(db: DB, from: string, to: string): number {
  let moved = 0;
  // The reads and the inserts share the connection the transaction opened, so `db` here is
  // already inside it; drizzle's `tx` handle is not a `DB` and could not be passed on.
  db.transaction(() => {
    for (const task of unfinished(db, from)) {
      if (entryId(db, to, task.id) !== undefined) continue;
      addToPlan(db, to, task.id);
      clearBlocks(db, task.id, from);
      moved += 1;
    }
  });
  return moved;
}

/** Tasks with a session on the day first, in the order their first session starts; the rest keep
 * their order after them. */
export function sortPlanByTime(db: DB, date: string): PlanTask[] {
  const current = listPlan(db, date);
  // Only the day being sorted: a session on any other day says nothing about this day's order.
  const byTask = blocksByTask(db, current.map((t) => t.id), { from: date, to: addDays(date, 1) });
  const firstStart = (id: number): string | undefined => byTask.get(id)?.[0]?.startsAt;
  const blocked = current.filter((t) => firstStart(t.id) !== undefined).sort((a, b) => firstStart(a.id)!.localeCompare(firstStart(b.id)!));
  const rest = current.filter((t) => firstStart(t.id) === undefined);
  return reorderPlan(db, date, [...blocked, ...rest].map((t) => t.id));
}

/**
 * How far back the app will ask about a day.
 *
 * Long enough to cover a weekend and a short holiday, short enough that coming back after a
 * month is not met with thirty questions nobody can answer. A plan older than this is never
 * asked about and never written to: the honest state of a day nobody remembers is unanswered.
 */
const ASK_BACK_DAYS = 14;

/** A past day waiting to be looked back on: what was planned, and whether it is finished with. */
export interface PlanReview {
  date: string;
  tasks: { id: number; title: string; where: string | null; done: boolean }[];
}

/**
 * The most recent past day whose plan has never been answered for.
 *
 * This is the question the app has never asked. Every number it reports about work -- overdue,
 * stalled, never completed -- is computed from task rows that only a person can close, because
 * the work itself happens where this machine cannot see it. Sixty-five open tasks and not one
 * completion is what a planner with no return leg produces: it is not a record of nothing
 * happening, it is a record of never having asked.
 *
 * Today is not offered. A day is reviewed once it is over, and asking at noon what happened
 * teaches the habit that the answer is "not yet".
 */
export function lastUnanswered(db: DB, today: string): PlanReview | null {
  const date = db
    .select({ date: dailyPlanEntries.date })
    .from(dailyPlanEntries)
    .where(and(lt(dailyPlanEntries.date, today), gte(dailyPlanEntries.date, addDays(today, -ASK_BACK_DAYS)), isNull(dailyPlanEntries.answeredAt)))
    .orderBy(desc(dailyPlanEntries.date))
    .get()?.date;
  if (date === undefined) return null;

  const rows = db
    .select({ task: tasks, where: containers.name })
    .from(dailyPlanEntries)
    .innerJoin(tasks, eq(tasks.id, dailyPlanEntries.taskId))
    .leftJoin(containers, eq(containers.id, tasks.containerId))
    .where(eq(dailyPlanEntries.date, date))
    .orderBy(asc(dailyPlanEntries.sortOrder), asc(dailyPlanEntries.id))
    .all();

  return {
    date,
    // Already finished is shown ticked rather than hidden: a day's plan is the thing being
    // looked back on, and a list that quietly drops the one you did read as if you had done less.
    tasks: rows.map((r) => ({ id: r.task.id, title: r.task.title, where: r.where, done: r.task.status === "done" })),
  };
}

/**
 * Answer for a day: these got done, the rest did not.
 *
 * The whole day is answered in one write, including the empty answer -- "none of it" is a fact
 * about the day, not a refusal to say. Only tasks on that day's plan can be closed by it, so a
 * stale page cannot complete something the day never carried.
 *
 * Returns what to put back to undo it, because this is the one write in the app that a mis-tick
 * makes permanent-looking: a task marked done leaves every open-work surface at once.
 */
export function answerPlan(db: DB, date: string, doneIds: number[], now: Date): { completed: number[] } {
  const planned = new Set(listPlan(db, date).map((t) => t.id));
  const completed: number[] = [];
  db.transaction(() => {
    for (const id of doneIds) {
      if (!planned.has(id)) continue;
      const before = getTask(db, id);
      if (!before || before.status === "done") continue;
      completeTask(db, id);
      completed.push(id);
    }
    db.update(dailyPlanEntries).set({ answeredAt: now.toISOString() }).where(eq(dailyPlanEntries.date, date)).run();
  });
  return { completed };
}

/** Put a day's review back: the tasks it closed reopen, and the day is unanswered again. */
export function unanswerPlan(db: DB, date: string, completed: number[]): void {
  db.transaction(() => {
    for (const id of completed) reopenTask(db, id);
    db.update(dailyPlanEntries).set({ answeredAt: null }).where(eq(dailyPlanEntries.date, date)).run();
  });
}
