"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PlanReview } from "@/domain/plan";
import { Button } from "../ui";

/** How long the line offering to take the answer back stays on screen, matching the desk's. */
const UNDO_MS = 12_000;

/**
 * The day it was, in the words you would use about it: "Friday" inside the last week, the date
 * once a weekday alone stops being unambiguous.
 */
function dayName(date: string, today: string): string {
  const then = new Date(`${date}T12:00:00`);
  const days = Math.round((new Date(`${today}T12:00:00`).getTime() - then.getTime()) / 86_400_000);
  if (days === 1) return "Yesterday";
  if (days <= 6) return `On ${then.toLocaleDateString("en-GB", { weekday: "long" })}`;
  return `On ${then.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}`;
}

function count(n: number): string {
  return ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] ?? String(n);
}

/**
 * What happened to the last day you planned.
 *
 * The app has never asked this, and it is the only question whose answer it cannot work out for
 * itself: the work happens on a machine it will never read. Everything else the desk says about
 * work -- sixty-five open, thirty-five days late, not one ever finished -- is arithmetic on rows
 * that only this band can close. A planner without it is not a record of nothing happening; it
 * is a record of never having asked.
 *
 * So it sits above the decisions rather than among them, because answering for yesterday is
 * what makes today's proposals true. Nothing is ticked to begin with: the honest default for a
 * day nobody has spoken for is that it is unspoken, and "none of it" is a real answer that must
 * be as cheap to give as any other -- the button says it out loud rather than hiding it behind
 * an empty press.
 */
export function PlanReviewBand({
  initial,
  today,
  onAnswered,
}: {
  initial: PlanReview | null;
  today: string;
  /** Closing a task changes what the desk below is about -- six overdue becomes four -- so the
   * queue is re-read rather than left asserting a count this band has just made untrue. */
  onAnswered?: () => void | Promise<void>;
}) {
  const [review, setReview] = useState(initial);
  const [done, setDone] = useState<Record<number, true>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undoable, setUndoable] = useState<{ date: string; completed: number[] } | null>(null);
  const [hidden, setHidden] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const settle = useCallback(
    (next: PlanReview | null) => {
      setReview(next);
      setDone({});
      window.dispatchEvent(new Event("sb:desk-changed"));
      void onAnswered?.();
    },
    [onAnswered],
  );

  const answer = useCallback(async () => {
    if (!review || busy) return;
    setBusy(true);
    setError(null);
    const date = review.date;
    const ticked = review.tasks.filter((t) => done[t.id]).map((t) => t.id);
    try {
      const res = await fetch("/api/plan/review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ date, done: ticked }),
      });
      const body = (await res.json()) as { completed?: number[]; review?: PlanReview | null; error?: string };
      if (!res.ok) {
        setError(body.error ?? "That did not go through");
        return;
      }
      settle(body.review ?? null);
      setUndoable({ date, completed: body.completed ?? [] });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setUndoable(null), UNDO_MS);
    } catch {
      setError("That did not go through");
    } finally {
      setBusy(false);
    }
  }, [review, done, busy, settle]);

  const undo = useCallback(async () => {
    if (!undoable) return;
    setBusy(true);
    try {
      const res = await fetch("/api/plan/review", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(undoable),
      });
      const body = (await res.json()) as { review?: PlanReview | null };
      settle(body.review ?? null);
      setUndoable(null);
    } catch {
      setError("Could not take that back");
    } finally {
      setBusy(false);
    }
  }, [undoable, settle]);

  if (undoable && !review) {
    return (
      <p className="m-0 flex items-center gap-3 text-[13px] text-fg-muted" role="status">
        <span>
          {undoable.completed.length === 0
            ? "Noted: none of it happened."
            : `Marked ${count(undoable.completed.length)} done.`}
        </span>
        <button type="button" onClick={() => void undo()} disabled={busy} className="focus-ring rounded-sm underline text-fg-faint hover:text-fg">
          Undo
        </button>
      </p>
    );
  }

  if (!review || hidden) return null;

  const ticked = review.tasks.filter((t) => done[t.id]).length;

  return (
    <section className="pane px-5 py-4 flex flex-col gap-3" aria-label="What happened to the last day you planned">
      <div className="flex items-baseline gap-3 flex-wrap">
        <h2 className="m-0 font-doc text-[19px] leading-snug font-normal">
          {dayName(review.date, today)} you planned {count(review.tasks.length)} {review.tasks.length === 1 ? "thing" : "things"}.
        </h2>
        <span className="text-[12.5px] text-fg-muted">What happened?</span>
      </div>

      <div className="flex flex-col">
        {review.tasks.map((task) => {
          const on = done[task.id] === true;
          return (
            <label
              key={task.id}
              title={task.title}
              className="group flex items-center gap-3 px-2 -mx-2 h-7 rounded-sm cursor-pointer hover:bg-layer-2"
            >
              <input
                type="checkbox"
                className="focus-ring w-[14px] h-[14px] accent-violet shrink-0"
                checked={on}
                onChange={() =>
                  setDone((d) => {
                    const next = { ...d };
                    if (on) delete next[task.id];
                    else next[task.id] = true;
                    return next;
                  })
                }
                aria-label={task.title}
              />
              <span className={`min-w-0 flex-1 truncate text-[13px] ${on ? "text-fg" : "text-fg-muted"}`}>{task.title}</span>
              {task.where && <span className="shrink-0 hidden sm:block w-[132px] truncate text-[11.5px] text-fg-faint">{task.where}</span>}
            </label>
          );
        })}
      </div>

      <div className="flex items-center gap-4 flex-wrap">
        {/* One button, both answers. Nothing done is a fact about the day, so it says so rather
            than reading as an empty press that failed to do anything. */}
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void answer()}>
          {ticked === 0 ? "None of it happened" : `${count(ticked)} of ${count(review.tasks.length)} got done`}
        </Button>
        <button type="button" onClick={() => setHidden(true)} className="focus-ring rounded-sm text-[11.5px] text-fg-faint hover:text-fg">
          Not now
        </button>
        {error && <span className="text-[12.5px] text-danger">{error}</span>}
      </div>
    </section>
  );
}
