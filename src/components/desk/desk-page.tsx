"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, BookOpen, RefreshCw } from "lucide-react";
import type { DeskDTO } from "@/lib/dto";
import type { SweepResult } from "@/domain/desk/sweep";
import Link from "next/link";
import { Button } from "../ui";
import { external, openOutside } from "@/lib/open-outside";
import { listsRows, sentenceFor, toAnswers, word, type Answer, type SheetRow } from "./sheet";
import { PRIMARY_LABELS } from "./answers";
import { SweepReadout } from "./sweep-readout";
import { InsightsBand } from "@/components/insights/insights-band";
import { PlanReviewBand } from "./plan-review";
import type { Insight } from "@/domain/insights";
import type { PlanReview } from "@/domain/plan";

/** How long the line offering to take the press back stays on screen. */
const UNDO_MS = 12_000;

/** It opens a sentence, so it opens with a capital. */
function capitalise(s: string): string {
  return `${s[0]?.toUpperCase() ?? ""}${s.slice(1)}`;
}

/** A month late is the only thing on the sheet worth a colour. */
function lateTint(days: number): string {
  return days >= 30 ? "text-danger" : "text-fg-muted";
}

/**
 * The desk as a sheet: every answer already drafted, every row it covers named under it, and one
 * press for the lot.
 *
 * This replaces a board of cards, which replaced one card at a time. The board was right that
 * seeing everything is what makes the page worth opening and wrong about what it was showing:
 * across 810 sweeps and sixteen proposals nothing was ever accepted, and the reason is legible in
 * the data rather than mysterious. Most mornings are the same decision asked twice -- two overdue
 * containers both answered "plan these for today", two captures both filed into the same project
 * -- so a board of seven cards was seven presses for four decisions, and a count ("4 tasks in Q1
 * Lab are overdue") is not something anybody can agree to without seeing the four.
 *
 * So: an answer is a sentence, the rows under it are the things it would do, each row can be
 * unticked on its own, and the press at the bottom applies whatever is left. The keyboard path
 * survives -- j and k move, space unticks, Enter presses -- because that was the real virtue of
 * one-at-a-time and it never needed the hiding to work.
 */
export function DeskPage({
  initial,
  insights = [],
  review = null,
  today,
}: {
  initial: DeskDTO;
  insights?: Insight[];
  /** The last day planned and never answered for, when there is one. */
  review?: PlanReview | null;
  today: string;
}) {
  const [desk, setDesk] = useState(initial);
  const [sweep, setSweep] = useState<SweepResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Rows you have taken out of the press, by row key. Nothing is "selected"; everything starts in. */
  const [dropped, setDropped] = useState<Record<string, true>>({});
  const [done, setDone] = useState<{ ids: number[]; rows: number; decisions: number } | null>(null);
  const [focus, setFocus] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const answers = useMemo(() => toAnswers(desk.proposals), [desk.proposals]);
  /** The rows in the order they are drawn, so j and k walk the sheet. An answer that draws no
   * list is walked by its own line, which is the one row it has. */
  const walk = useMemo(() => answers.flatMap((a) => (listsRows(a) ? a.rows : a.rows.slice(0, 1))), [answers]);
  const live = useCallback((row: SheetRow) => dropped[row.key] === undefined, [dropped]);

  const settle = useCallback((next: DeskDTO) => {
    setDesk(next);
    window.dispatchEvent(new Event("sb:desk-changed"));
  }, []);

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const reread = useCallback(async () => {
    const res = await fetch("/api/desk", { cache: "no-store" });
    if (res.ok) settle((await res.json()) as DeskDTO);
  }, [settle]);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/desk/refresh", { method: "POST" });
      if (res.ok) setSweep((await res.json()) as SweepResult);
      await reread();
      setDropped({});
    } finally {
      setBusy(false);
    }
  }, [reread]);

  // The context lookup is the one slow thing a sweep can start: a model round trip per new card.
  // Polled because the only signal it has finished is the desk having changed.
  useEffect(() => {
    if (!sweep?.briefing) return;
    const every = setInterval(() => void reread(), 4000);
    const stop = setTimeout(() => clearInterval(every), 60_000);
    return () => {
      clearInterval(every);
      clearTimeout(stop);
    };
  }, [sweep, reread]);

  /** What the press will send: a card, and the rows of it still in. */
  const answerable = useMemo(() => answers.filter((a) => !a.asks), [answers]);

  /** What pressing these answers would send: a card each, and the rows of it still ticked. */
  const pressFor = useCallback(
    (list: Answer[]) => {
      const perCard = new Map<number, { id: number; only?: number[] }>();
      let rows = 0;
      for (const answer of list) {
        for (const row of answer.rows) {
          if (!live(row)) continue;
          rows += 1;
          const entry = perCard.get(row.proposalId) ?? { id: row.proposalId };
          if (row.ref !== null) entry.only = [...(entry.only ?? []), row.ref];
          perCard.set(row.proposalId, entry);
        }
      }
      return { cards: [...perCard.values()], rows, decisions: list.filter((a) => a.rows.some(live)).length };
    },
    [live],
  );

  const press = useMemo(() => pressFor(answerable), [pressFor, answerable]);

  /**
   * Put one answer through, or the whole sheet.
   *
   * The sheet was built around a single press at the bottom, on the argument that most mornings
   * are one decision asked twice. True, and still not the whole morning: agreeing with the one
   * answer you are reading meant unticking every row of every other answer first, which is the
   * opposite of what the sheet was for. So each answer carries its own button, saying what
   * accepting it does, and the press at the bottom still takes the lot.
   */
  const apply = useCallback(async (only?: Answer) => {
    const sending = only ? pressFor([only]) : press;
    if (sending.cards.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/desk/apply", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accept: sending.cards }),
      });
      const body = (await res.json()) as { applied?: { id: number }[]; failed?: { error: string }[]; desk?: DeskDTO; error?: string };
      if (!res.ok || !body.desk) {
        setError(body.error ?? "That did not go through");
        return;
      }
      settle(body.desk);
      // Only a full press clears the unticks: after a single answer the rest of the sheet is
      // still on screen, and silently reticking rows you had just taken out would be a lie.
      if (!only) setDropped({});
      setDone({ ids: (body.applied ?? []).map((a) => a.id), rows: sending.rows, decisions: sending.decisions });
      if (body.failed && body.failed.length > 0) setError(`${body.failed.length} did not go through: ${body.failed[0]!.error}`);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setDone(null), UNDO_MS);
    } catch {
      setError("That did not go through");
    } finally {
      setBusy(false);
    }
  }, [press, pressFor, busy, settle]);

  const undo = useCallback(async () => {
    if (!done) return;
    setBusy(true);
    try {
      await Promise.all(done.ids.map((id) => fetch(`/api/desk/${id}`, { method: "DELETE" })));
      await reread();
      setDone(null);
    } catch {
      setError("Could not take that back");
    } finally {
      setBusy(false);
    }
  }, [done, reread]);

  /**
   * Never ask this again.
   *
   * Unticking a row defers it -- it stays on the desk and comes back on the next sweep -- so the
   * sheet needs one more verb for the kind you never want offered. It is also the only thing the
   * ranker learns from: `dismissRate` is what pushes a kind you keep refusing down the page, and
   * a sheet with no way to refuse would quietly stop that feedback.
   */
  const never = useCallback(
    async (ids: number[]) => {
      setBusy(true);
      try {
        await Promise.all(
          ids.map((id) =>
            fetch(`/api/desk/${id}`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ decision: "dismiss" }),
            }),
          ),
        );
        await reread();
      } catch {
        setError("That did not go through");
      } finally {
        setBusy(false);
      }
    },
    [reread],
  );

  /** The prediction's two answers. Resolving opens the log, which is where the claim lives. */
  const resolve = useCallback(
    async (id: number) => {
      setBusy(true);
      try {
        const res = await fetch(`/api/desk/${id}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ decision: "accept" }),
        });
        const body = (await res.json()) as { href?: string; desk?: DeskDTO };
        if (body.desk) settle(body.desk);
        if (body.href) window.location.href = body.href;
      } finally {
        setBusy(false);
      }
    },
    [settle],
  );

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "u" && done) {
        e.preventDefault();
        void undo();
      } else if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setFocus((i) => Math.min(i + 1, walk.length - 1));
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setFocus((i) => Math.max(i - 1, 0));
      } else if (e.key === " ") {
        const row = walk[focus];
        if (!row) return;
        e.preventDefault();
        setDropped((d) => {
          const next = { ...d };
          if (next[row.key]) delete next[row.key];
          else next[row.key] = true;
          return next;
        });
      } else if (e.key === "Enter") {
        e.preventDefault();
        void apply();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [walk, focus, apply, undo, done]);

  const all = answerable.reduce((n, a) => n + a.rows.length, 0);

  return (
    <div className="flex flex-col gap-5 w-full max-w-[64rem] mx-auto px-1 pt-2 sm:pt-5">
      {/* Above everything, including a clear desk: "nothing is waiting on you" is only true if
          the last day you planned has been spoken for. */}
      <PlanReviewBand initial={review} today={today} onAnswered={reread} />
      {desk.proposals.length === 0 ? (
        <>
          <h1 className="m-0 font-doc text-[28px] leading-tight font-normal">
            {done ? `Applied ${word(done.decisions)}. The desk is clear.` : "The desk is clear."}
          </h1>
          {done ? (
            <p className="m-0 flex items-center gap-3 text-[13px] text-fg-muted" role="status">
              <span>
                {done.rows} {done.rows === 1 ? "row" : "rows"} went through in one press.
              </span>
              <button type="button" onClick={() => void undo()} disabled={busy} className="focus-ring rounded-sm underline text-fg-faint hover:text-fg">
                Undo all of it
              </button>
            </p>
          ) : (
            <p className="m-0 text-[13px] text-fg-muted">Nothing is waiting on you. The next sweep is in a quarter of an hour.</p>
          )}
          <InsightsBand insights={insights} />
        </>
      ) : (
        <>
          <header className="flex items-end gap-4">
            <div className="min-w-0">
              <h1 className="m-0 font-doc text-[28px] leading-[1.22] font-normal tracking-[-0.012em] max-w-[30ch]">
                {desk.proposals.length} {desk.proposals.length === 1 ? "thing was noticed" : "things were noticed"}.{" "}
                {answerable.length === 1 ? "One answer covers" : `${capitalise(word(answerable.length))} answers cover`}{" "}
                {answerable.length === 1 ? "it" : "them"}.
              </h1>
              <p className="m-0 mt-2 text-[13px] text-fg-muted max-w-[72ch]">
                Each answer names every row it covers. Untick anything you disagree with and it stays on the desk; nothing is applied until you press.
              </p>
            </div>
            <span className="flex-1" />
            <Button size="sm" variant="ghost" icon={RefreshCw} disabled={busy} onClick={() => void refresh()}>
              Refresh
            </Button>
          </header>

          {sweep && <SweepReadout sweep={sweep} onDismiss={() => setSweep(null)} />}
          <InsightsBand insights={insights} />

          <div className="pane overflow-hidden">
            {answers.map((answer) => {
              const liveRows = answer.rows.filter(live);
              const on = liveRows.length > 0;
              const lists = listsRows(answer);
              // An answer with no list under it is its own row as far as the keyboard goes, so
              // the focus has to be visible on the line rather than on a list that is not there.
              const headFocused = !lists && walk[focus]?.key === answer.rows[0]?.key;
              return (
                <section key={answer.key} className="hairline-row px-5 py-4 flex flex-col gap-2.5" aria-label={sentenceFor(answer, liveRows.length)}>
                  {answer.asks ? (
                    // Nothing here can know what happened on a machine it cannot see, so this is
                    // the one answer with no tick and its own two buttons.
                    <div className="flex items-start gap-5 flex-wrap">
                      <div className="min-w-0 flex-1">
                        <p className="m-0 font-doc text-[19px] leading-snug">{sentenceFor(answer, 1)}</p>
                        <p className="m-0 mt-1 text-[12.5px] text-fg-muted max-w-[72ch]">{answer.because} Only you can see that.</p>
                      </div>
                      <div className="flex items-center gap-2 pt-0.5">
                        <Button size="sm" disabled={busy} onClick={() => void resolve(answer.proposalIds[0]!)}>
                          Resolve it
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className={`flex items-start gap-5 px-2 -mx-2 py-1 -my-1 rounded-sm ${headFocused ? "bg-layer-3" : ""}`}>
                        <label className="flex items-start gap-3.5 cursor-pointer min-w-0 flex-1">
                          <input
                            type="checkbox"
                            className="focus-ring mt-1.5 w-[17px] h-[17px] accent-violet shrink-0"
                            checked={on}
                            onChange={() =>
                              setDropped((d) => {
                                const next = { ...d };
                                for (const row of answer.rows) {
                                  if (on) next[row.key] = true;
                                  else delete next[row.key];
                                }
                                return next;
                              })
                            }
                            aria-label={sentenceFor(answer, liveRows.length)}
                          />
                          <span className={`min-w-0 ${on ? "" : "opacity-45"}`}>
                            <span className="block font-doc text-[19px] leading-snug">{sentenceFor(answer, liveRows.length)}</span>
                            <span className="block mt-1 text-[12.5px] leading-relaxed text-fg-muted max-w-[72ch]">{answer.because}</span>
                          </span>
                        </label>
                        {/* This answer alone, in the words of what accepting it does. The press at
                            the bottom is still there for the whole sheet; this is for the morning
                            where you agree with one of five and not the other four. */}
                        <Button size="sm" disabled={busy || liveRows.length === 0} onClick={() => void apply(answer)}>
                          {PRIMARY_LABELS[answer.kind](liveRows.length)}
                        </Button>
                      </div>

                      <div className="flex items-start gap-4 flex-wrap pl-[31px]">
                        <button
                          type="button"
                          onClick={() => void never(answer.proposalIds)}
                          disabled={busy}
                          className="focus-ring rounded-sm text-[11.5px] text-fg-faint hover:text-fg"
                        >
                          Never ask again
                        </button>
                        {answer.refusals && <span className="text-[11.5px] text-fg-faint">{answer.refusals}</span>}
                      </div>
                      {(answer.origin?.href || answer.brief) && (
                        <div className="flex items-start gap-4 flex-wrap pl-[31px]">
                          {answer.origin?.href &&
                            // A row's origin can be outside the app -- a Slack message lives in
                            // Slack. Following one as a link navigates the window showing it,
                            // which in the desktop shell is the app's own, so an external one is
                            // handed to macOS instead.
                            (external(answer.origin.href) ? (
                              <button
                                type="button"
                                onClick={() => void openOutside(answer.origin!.href!)}
                                className="focus-ring rounded-sm flex items-center gap-1 text-[11.5px] text-fg-faint hover:text-fg max-w-[18rem]"
                              >
                                <span className="truncate">{answer.origin.label}</span>
                                <ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden />
                              </button>
                            ) : (
                              <Link
                                href={answer.origin.href}
                                className="focus-ring rounded-sm flex items-center gap-1 text-[11.5px] text-fg-faint hover:text-fg max-w-[18rem]"
                              >
                                <span className="truncate">{answer.origin.label}</span>
                                <ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden />
                              </Link>
                            ))}
                          {answer.brief && (
                            /* What you already wrote about this: the reason a knowledge base is
                               worth having rather than a search page. Quiet by design -- it is
                               evidence for a decision, not the decision. */
                            <Link
                              href={`/items/${answer.brief.itemId}`}
                              className="focus-ring group/brief min-w-0 flex items-baseline gap-2 rounded-sm text-[11.5px] text-fg-faint hover:text-fg"
                            >
                              <BookOpen size={11} className="shrink-0 translate-y-0.5" aria-hidden />
                              <span className="truncate font-medium">{answer.brief.title}</span>
                              <span className="truncate hidden lg:block max-w-[28rem]">{answer.brief.excerpt}</span>
                            </Link>
                          )}
                        </div>
                      )}

                      {/* Which ones: every row a counted answer covers, each droppable on its own. */}
                      {lists && (
                        <div className={`flex flex-col pl-[31px] ${on ? "" : "opacity-45"}`}>
                          {answer.rows.map((row) => {
                            const rowOn = live(row);
                            const focused = walk[focus]?.key === row.key;
                            return (
                              <label
                                key={row.key}
                                title={row.title}
                                className={`group flex items-center gap-3 px-2 -mx-2 h-7 rounded-sm cursor-pointer ${focused ? "bg-layer-3" : "hover:bg-layer-2"}`}
                              >
                                <input
                                  type="checkbox"
                                  className="focus-ring w-[14px] h-[14px] accent-violet shrink-0"
                                  checked={rowOn}
                                  onChange={() =>
                                    setDropped((d) => {
                                      const next = { ...d };
                                      if (rowOn) next[row.key] = true;
                                      else delete next[row.key];
                                      return next;
                                    })
                                  }
                                  aria-label={row.title}
                                />
                                <span className={`min-w-0 flex-1 truncate text-[13px] ${rowOn ? "text-fg-muted" : "text-fg-faint line-through"}`}>
                                  {row.title}
                                </span>
                                {row.where && <span className="shrink-0 hidden sm:block w-[132px] truncate text-[11.5px] text-fg-faint">{row.where}</span>}
                                <span className={`shrink-0 w-10 text-right font-mono tabular-nums text-[11.5px] ${rowOn ? lateTint(row.waitedDays) : "text-fg-faint"}`}>
                                  {row.waitedDays}d
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </section>
              );
            })}
          </div>

          {/* The press, on the bottom edge where this app keeps its dock. */}
          <div className="sticky bottom-0 z-10 flex items-center gap-4 flex-wrap pt-3 pb-3 bg-gradient-to-t from-carbon from-70% to-transparent">
            <Button variant="primary" disabled={busy || press.cards.length === 0} onClick={() => void apply()}>
              {press.decisions === 0 ? "Nothing ticked" : `Apply ${word(press.decisions)} ${press.decisions === 1 ? "decision" : "decisions"}`}
            </Button>
            <span className="font-mono tabular-nums text-[12px] text-fg-muted">
              {press.rows} of {all} rows
            </span>
            {done && (
              <span className="flex items-center gap-2 text-[12.5px] text-fg-muted" role="status">
                <span>
                  Applied {word(done.decisions)} — {done.rows} {done.rows === 1 ? "row" : "rows"}.
                </span>
                <button type="button" onClick={() => void undo()} disabled={busy} className="focus-ring rounded-sm underline text-fg-faint hover:text-fg">
                  Undo
                </button>
              </span>
            )}
            <span className="flex-1" />
            <span className="hidden sm:flex items-center gap-1.5 text-[11px] text-fg-faint" aria-hidden>
              {[
                { key: "j", what: "move" },
                { key: "space", what: "untick" },
                { key: "Enter", what: "apply" },
              ].map(({ key, what }) => (
                <span key={key} className="flex items-center gap-1">
                  <kbd className="kbd">{key}</kbd>
                  {what}
                </span>
              ))}
            </span>
          </div>

          {error && <p className="m-0 text-[12.5px] text-danger">{error}</p>}
        </>
      )}
    </div>
  );
}
