"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, BookOpen, Check, Clock, RefreshCw, X } from "lucide-react";
import type { DeskDTO, ProposalDTO } from "@/lib/dto";
import type { SweepResult } from "@/domain/desk/sweep";
import { relativeTime } from "@/lib/format";
import { Button } from "../ui";
import { PRIMARY_LABELS, dismissNote, groupIntoSections } from "./answers";
import { KINDS, PRESSURE_EDGE, PRESSURE_LABEL, pressureOf } from "./kinds";
import { SweepReadout } from "./sweep-readout";
import { InsightsBand } from "@/components/insights/insights-band";
import type { Insight } from "@/domain/insights";

/** An origin that is not a path into this app -- a Slack permalink, a deep link into another app. */
function external(href: string): boolean {
  return !href.startsWith("/");
}

/** Let macOS route it: `slack://` reaches the installed Slack, `https://` the default browser. */
async function openOutside(href: string): Promise<void> {
  await fetch("/api/open", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: href }),
  });
}

/** How long the line offering to take an answer back stays on screen. */
const UNDO_MS = 8000;

interface Answered {
  id: number;
  label: string;
  href?: string;
  undoable: boolean;
}

/**
 * The desk: everything open, grouped by the kind of attention it needs, each row carrying what it
 * is about and where to go and look at it.
 *
 * This replaces one-card-at-a-time, which was argued for on the grounds that "a queue you can scan
 * is a queue you can defer" and lost on the evidence: across 810 sweeps nothing was ever decided.
 * Hiding nine of ten things gives you no reason to open the page, and a page you do not open
 * cannot be answered. Seeing the whole picture is what makes it worth opening; the sections and
 * the grouped rows are what keep it short enough to read.
 *
 * Tabs were the obvious alternative and were rejected for the same reason the board exists: a tab
 * is a thing you do not look at.
 *
 * The fast path survives. j and k move, Enter, . and N answer the focused row, so the list can be
 * worked top to bottom without touching the mouse -- which is what one-at-a-time was really
 * protecting, and it never needed the hiding to do it.
 */
// `insights` defaults to none so a desk can be rendered from a payload alone, which is what
// every test of the queue does and what the band is irrelevant to.
export function DeskPage({ initial, insights = [] }: { initial: DeskDTO; insights?: Insight[] }) {
  const router = useRouter();
  const [desk, setDesk] = useState(initial);
  const [answered, setAnswered] = useState<Answered | null>(null);
  const [busy, setBusy] = useState(false);
  // What the last sweep did, kept rather than discarded: the route has always returned it, and the
  // page throwing it away is what made Refresh a button that provably did something and said
  // nothing at all about what.
  const [sweep, setSweep] = useState<SweepResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState(0);
  // Counted here rather than read from the server: it is what this sitting has got through, which
  // is the number worth seeing at the end of it.
  const [done, setDone] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sections = useMemo(() => groupIntoSections(desk.proposals), [desk.proposals]);
  /** The rows in the order they are drawn, so j and k walk the page rather than the raw ranking. */
  const ordered = useMemo(() => sections.flatMap((s) => s.cards), [sections]);
  const focusedCard: ProposalDTO | undefined = ordered[Math.min(focused, ordered.length - 1)];

  const settle = useCallback((next: DeskDTO) => {
    setDesk(next);
    window.dispatchEvent(new Event("sb:desk-changed"));
  }, []);

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const answer = useCallback(
    async (card: ProposalDTO | undefined, decision: "accept" | "snooze" | "dismiss") => {
      if (!card || busy) return;
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`/api/desk/${card.id}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ decision }),
        });
        const body = (await res.json()) as { label?: string; href?: string; undoable?: boolean; desk?: DeskDTO; error?: string };
        if (!res.ok) {
          setError(body.error ?? "That did not go through");
          return;
        }
        settle(body.desk!);
        setDone((n) => n + 1);
        setAnswered({ id: card.id, label: body.label ?? "Done", href: body.href, undoable: body.undoable ?? false });
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setAnswered(null), UNDO_MS);
      } catch {
        setError("That did not go through");
      } finally {
        setBusy(false);
      }
    },
    [busy, settle],
  );

  const undo = useCallback(async () => {
    if (!answered) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/desk/${answered.id}`, { method: "DELETE" });
      const body = (await res.json()) as { undone: boolean; desk: DeskDTO };
      settle(body.desk);
      if (body.undone) setDone((n) => Math.max(0, n - 1));
      setAnswered(null);
    } catch {
      setError("Could not take that back");
    } finally {
      setBusy(false);
    }
  }, [answered, settle]);

  const reread = useCallback(async () => {
    const res = await fetch("/api/desk", { cache: "no-store" });
    if (res.ok) settle((await res.json()) as DeskDTO);
  }, [settle]);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      // The route runs the sweep rather than queueing it, so by the time this answers the
      // proposals table is already the new one -- no sleep to guess at, which is what used to
      // make the button re-read the desk it already had. What it answers *with* is the account
      // of the sweep, which the page used to drop on the floor.
      const res = await fetch("/api/desk/refresh", { method: "POST" });
      if (res.ok) setSweep((await res.json()) as SweepResult);
      await reread();
    } finally {
      setBusy(false);
    }
  }, [reread]);

  // The context lookup is the one slow thing a sweep can start: a model round trip per new card,
  // ten seconds or so each, with the notes landing on the cards as it goes. Polled because the
  // only signal that it has finished is the desk having changed.
  // ponytail: fixed window, a job-status endpoint if the lookup ever grows a queue worth watching.
  useEffect(() => {
    if (!sweep?.briefing) return;
    const every = setInterval(() => void reread(), 4000);
    const stop = setTimeout(() => clearInterval(every), 60_000);
    return () => {
      clearInterval(every);
      clearTimeout(stop);
    };
  }, [sweep, reread]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "u" && answered?.undoable) {
        e.preventDefault();
        void undo();
        return;
      }
      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setFocused((i) => Math.min(i + 1, ordered.length - 1));
        return;
      }
      if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setFocused((i) => Math.max(i - 1, 0));
        return;
      }
      if (!focusedCard) return;
      // One key per answer, because they differ per row and Enter cannot mean three things.
      if (e.key === "Enter" || e.key === "1") {
        e.preventDefault();
        void answer(focusedCard, "accept");
      } else if (e.key === "." || e.key === "2") {
        e.preventDefault();
        void answer(focusedCard, "snooze");
      } else if (e.key === "n" || e.key === "3") {
        e.preventDefault();
        void answer(focusedCard, "dismiss");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusedCard, ordered.length, answer, undo, answered]);

  const hidden = desk.open - desk.proposals.length;

  return (
    /* 52rem is a reading measure and these rows are not prose: a card is a short title, one line
       of evidence and three buttons, which left 624px of a 1456px window empty and still pushed
       the sixth card below the fold. Wider, and two abreast once there is room for it. */
    <div className="flex flex-col gap-5 w-full max-w-[52rem] lg:max-w-[64rem] xl:max-w-[76rem] mx-auto px-1 pt-2 sm:pt-5">
      <header className="flex items-center gap-3">
        <span className="font-mono tabular-nums text-[11.5px] text-fg-faint">
          {desk.open} {desk.open === 1 ? "decision" : "decisions"}
          {done > 0 && ` · ${done} answered`}
        </span>
        <span className="flex-1" />
        {/* The keys were `⏎ · . · n`, in which the snooze key IS a period and the separators were
            middle dots -- the same character doing two jobs, at 11px in the faintest grey. */}
        <span className="hidden sm:flex items-center gap-1.5 text-[11px] text-fg-faint" aria-hidden>
          {[
            { key: "j", what: "move" },
            { key: "Enter", what: "yes" },
            { key: ".", what: "later" },
            { key: "N", what: "never" },
          ].map(({ key, what }) => (
            <span key={key} className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded border border-hairline bg-layer-2 font-mono text-[10.5px] text-fg-muted">{key}</kbd>
              {what}
            </span>
          ))}
        </span>
        <Button size="sm" variant="ghost" icon={RefreshCw} disabled={busy} onClick={() => void refresh()}>
          Refresh
        </Button>
      </header>

      {sweep && <SweepReadout sweep={sweep} onDismiss={() => setSweep(null)} />}

      {/* Above the queue, not in it: a card here has no answer to give, and the sweep readout
          below the header is already the place this page puts things that are read rather than
          decided. It is also the half that explains the other -- "no meeting is a meeting" is why
          nothing is ever prepared -- so it reads first. */}
      <InsightsBand insights={insights} />

      {ordered.length === 0 ? (
        // Two empty states, because they say different things: one is the end of a sitting and
        // carries what it was worth, the other is simply a quiet morning.
        <p className="m-0 text-[13px] text-fg-muted">
          {done > 0 ? `Desk clear — ${done} ${done === 1 ? "decision" : "decisions"} made.` : "Desk clear."}
        </p>
      ) : (
        sections.map((section) => (
          <section key={section.id} className="flex flex-col gap-2" aria-label={section.title}>
            <div className="flex items-baseline gap-2">
              <h2 className="m-0 micro">{section.title}</h2>
              <span className="font-mono tabular-nums text-[11px] text-fg-faint">{section.cards.length}</span>
            </div>
            {/* A section of one stays full width rather than leaving half a row empty -- the grid
                is here to fit more on the screen, and a column of gaps fits less. */}
            <div className={section.cards.length > 1 ? "grid gap-1.5 lg:grid-cols-2" : "flex flex-col gap-1.5"}>
              {section.cards.map((card) => (
                <Row
                  key={card.id}
                  card={card}
                  busy={busy}
                  focused={focusedCard?.id === card.id}
                  onFocus={() => setFocused(ordered.findIndex((c) => c.id === card.id))}
                  onAnswer={(decision) => void answer(card, decision)}
                />
              ))}
            </div>
          </section>
        ))
      )}

      {hidden > 0 && <p className="m-0 text-[12px] text-fg-faint">{hidden} more waiting, held back so this page stays readable.</p>}

      {answered && (
        <p className="m-0 flex items-center gap-2 text-[12.5px] text-fg-muted" role="status">
          <span>{answered.label}.</span>
          {answered.undoable && (
            <button type="button" onClick={() => void undo()} disabled={busy} className="focus-ring rounded-sm underline text-fg-faint hover:text-fg">
              Undo
            </button>
          )}
          {answered.href && (
            <button type="button" onClick={() => router.push(answered.href!)} className="focus-ring rounded-sm underline text-fg-faint hover:text-fg">
              Open it
            </button>
          )}
        </p>
      )}

      {error && <p className="m-0 text-[12.5px] text-danger">{error}</p>}
    </div>
  );
}

/**
 * One decision, with its evidence and its source on it.
 *
 * The source is the part the single card never had. A sentence you cannot check is one you either
 * take on trust or ignore, and ignoring is cheaper -- so every row names the thing it is about and
 * links to it wherever there is somewhere to go.
 *
 * Three things on a row exist to tell it apart from the row above, because eleven kinds used to
 * render as one: six cards of identical shape, with nothing saying whether this was a date gone by
 * or a file with no home. The left edge carries the pressure, the icon and label carry the kind,
 * and a grouped card's count is set in front of the title rather than left inside the prose. The
 * page was not monotonous because it was plain; it was monotonous because every row said the same
 * amount.
 */
function Row({
  card,
  busy,
  focused,
  onFocus,
  onAnswer,
}: {
  card: ProposalDTO;
  busy: boolean;
  focused: boolean;
  onFocus: () => void;
  onAnswer: (decision: "accept" | "snooze" | "dismiss") => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const note = dismissNote(card.dismissRate);
  const { icon: Icon, label } = KINDS[card.kind];
  const pressure = pressureOf(card.rank);
  const tint = pressure === "high" ? "text-danger" : pressure === "medium" ? "text-warn" : "text-fg-faint";

  useEffect(() => {
    // Optional-called: jsdom has no scrollIntoView, and a keyboard nicety must never be the thing
    // that stops the page rendering.
    if (focused) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [focused]);

  return (
    <div
      ref={ref}
      onMouseEnter={onFocus}
      className={`pane border-l-2 ${PRESSURE_EDGE[pressure]} px-3.5 py-3 flex flex-col gap-2.5 transition-colors ${
        focused ? "border-violet bg-layer-2" : ""
      }`}
    >
      <div className="flex flex-col gap-1 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Icon size={12} className={`shrink-0 ${tint}`} aria-hidden />
          <span className="font-mono text-[11px] text-fg-faint">{label}</span>
          <span className="flex-1" />
          {/* Two ages, and they answer different questions: the evidence says how late the thing
              itself is, this says how long the desk has been asking. A card you have walked past
              four times is worth being able to see. */}
          <span className="shrink-0 text-[11px] text-fg-faint" title={PRESSURE_LABEL[pressure]}>
            noticed {relativeTime(card.createdAt)}
          </span>
        </div>
        <div className="flex items-baseline gap-2 min-w-0">
          {card.count > 1 && (
            <span className="shrink-0 font-mono tabular-nums text-[17px] leading-none text-violet-bright" aria-label={`${card.count} items`}>
              {card.count}
            </span>
          )}
          <h3 className="m-0 text-[14px] font-medium leading-snug text-balance min-w-0">{card.title}</h3>
        </div>
        <p className="m-0 text-[12.5px] text-fg-muted">{card.detail}</p>
        {note && <p className="m-0 text-[11.5px] text-fg-faint">{note}</p>}
        {card.brief && (
          /* What you already wrote about this. The reason a knowledge base is worth having rather
             than a search page: the context arrives beside the thing it is context for, instead of
             waiting in a box you have to remember to go and type into. Quiet by design -- it is
             evidence for a decision, not the decision. */
          <Link
            href={`/items/${card.brief.itemId}`}
            className="group/brief mt-1 block rounded-md border border-hairline bg-surface-sunken/60 px-2.5 py-1.5 no-underline transition-colors hover:border-hairline-strong hover:bg-surface-sunken"
          >
            <span className="flex items-center gap-1.5 text-[10.5px] uppercase tracking-wide text-fg-faint">
              <BookOpen size={11} aria-hidden />
              From your notes
            </span>
            <span className="mt-0.5 block text-[11.5px] font-medium text-fg-muted group-hover/brief:text-fg">{card.brief.title}</span>
            <span className="mt-0.5 block text-[11.5px] leading-snug text-fg-faint line-clamp-2">{card.brief.excerpt}</span>
          </Link>
        )}
      </div>

      {/* Pinned to the bottom so two cards sharing a grid row line their buttons up. */}
      <div className="mt-auto flex items-center gap-2 flex-wrap">
        <Button size="sm" variant="primary" icon={Check} disabled={busy} onClick={() => onAnswer("accept")}>
          {PRIMARY_LABELS[card.kind](card.count)}
        </Button>
        <Button size="sm" variant="ghost" icon={Clock} disabled={busy} onClick={() => onAnswer("snooze")}>
          Not now
        </Button>
        <Button size="sm" variant="ghost" icon={X} disabled={busy} onClick={() => onAnswer("dismiss")}>
          Never
        </Button>
        <span className="flex-1" />
        {card.origin &&
          (card.origin.href ? (
            // A row's origin can be outside the app -- a Slack message lives in Slack. Following
            // one as a link navigates the window showing it, which in the desktop shell is the
            // app's own: clicking a Slack row replaced Second Brain with Slack's web client. An
            // external one is handed to macOS instead, which routes `slack://` to the real app.
            external(card.origin.href) ? (
              <button
                type="button"
                onClick={() => void openOutside(card.origin!.href!)}
                className="focus-ring rounded-sm flex items-center gap-1 text-[11.5px] text-fg-faint hover:text-fg max-w-[14rem]"
              >
                <span className="truncate">{card.origin.label}</span>
                <ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden />
              </button>
            ) : (
              <Link
                href={card.origin.href}
                className="focus-ring rounded-sm flex items-center gap-1 text-[11.5px] text-fg-faint hover:text-fg max-w-[14rem]"
              >
                <span className="truncate">{card.origin.label}</span>
                <ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden />
              </Link>
            )
          ) : (
            <span className="text-[11.5px] text-fg-faint max-w-[14rem] truncate">{card.origin.label}</span>
          ))}
      </div>
    </div>
  );
}
