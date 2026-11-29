import {
  CalendarClock,
  CalendarPlus,
  CalendarX,
  Gauge,
  Gavel,
  Handshake,
  Inbox,
  MessageCircleQuestion,
  PauseCircle,
  Reply,
  Target,
  type LucideIcon,
} from "lucide-react";
import type { ProposalKind } from "@/db/enums";

/**
 * What each source is, in a word and in a sentence.
 *
 * Both halves exist because they answer different questions in different places. `label` and
 * `icon` go on the card, where eleven kinds used to render as one kind: the page was six rows of
 * identical shape, and nothing on a row said whether it was about a date gone by or a file with
 * no home. `looksFor` is for the sweep's account, where the useful thing is not the identifier a
 * generator happens to be called but the question it asked -- "tasks past their due date", not
 * `task_overdue`.
 *
 * Keyed by `ProposalKind`, so adding a generator makes this fail to compile until it has a name
 * a person can read.
 */
export const KINDS: Record<ProposalKind, { label: string; icon: LucideIcon; looksFor: string }> = {
  meeting_unprepared: { label: "Meeting", icon: CalendarClock, looksFor: "meetings coming up with no prep note" },
  commitment_unbooked: { label: "Unbooked", icon: CalendarPlus, looksFor: "commitments with no time set aside" },
  commitment_owed: { label: "Owed", icon: Handshake, looksFor: "what you owe someone else" },
  prediction_due: { label: "Prediction", icon: Target, looksFor: "predictions ready to be resolved" },
  task_overrun: { label: "Over estimate", icon: Gauge, looksFor: "tasks past the time you estimated" },
  task_stalled: { label: "Stalled", icon: PauseCircle, looksFor: "planned tasks nobody has touched" },
  task_overdue: { label: "Past due", icon: CalendarX, looksFor: "tasks past their due date" },
  capture_unfiled: { label: "Unfiled", icon: Inbox, looksFor: "captures with no home yet" },
  decision_stale: { label: "Decision", icon: Gavel, looksFor: "decisions past their review date" },
  ask_unanswered: { label: "Asked you", icon: MessageCircleQuestion, looksFor: "questions someone asked you" },
  reply_awaited: { label: "Awaiting reply", icon: Reply, looksFor: "replies you are still waiting for" },
};

/**
 * Three bands off the rank, which is `urgency * weight * (1 - dismissal)` and already 0..1.
 *
 * Bands rather than a continuous scale because a colour nobody can name is decoration: "this one
 * is on fire" and "this one can wait" are the only two readings anyone takes off a row at a
 * glance, and the third is the quiet default. Drawn as the card's left edge -- the one place a
 * colour can carry meaning without competing with the words.
 */
export type Pressure = "high" | "medium" | "low";

export function pressureOf(rank: number): Pressure {
  if (rank >= 0.55) return "high";
  if (rank >= 0.3) return "medium";
  return "low";
}

/** Set as an inline style rather than a `border-l-*` utility: `.pane` is unlayered CSS and so
 *  outranks every Tailwind border utility, which is how a `border-l-danger` on a card can look
 *  entirely correct in the markup and draw nothing at all. */
export const PRESSURE_EDGE: Record<Pressure, string> = {
  high: "var(--color-danger)",
  medium: "var(--color-warn)",
  low: "var(--color-hairline-strong)",
};

export const PRESSURE_LABEL: Record<Pressure, string> = {
  high: "needs an answer now",
  medium: "worth answering today",
  low: "no rush",
};
