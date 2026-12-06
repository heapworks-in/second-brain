"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CircleAlert, CircleCheck, Info } from "lucide-react";
import type { Insight } from "@/domain/insights";
import { external, openOutside } from "@/lib/open-outside";

const TONE: Record<Insight["severity"], { icon: typeof Info; className: string; label: string }> = {
  blocked: { icon: CircleAlert, className: "text-danger", label: "Not working" },
  notable: { icon: Info, className: "text-fg-muted", label: "Worth knowing" },
  good: { icon: CircleCheck, className: "text-violet-bright", label: "Working" },
};

/**
 * What the app has noticed, above the decisions it wants made.
 *
 * This had a page and a dock entry of its own, on a distinction that is real in the code and
 * useless to a reader: a proposal asks you to decide something, an insight asks nothing. Kept
 * apart, each needed its own visit -- and the numbers said neither got one. Seven decisions had
 * been waiting since the day they appeared, and five findings had never been read, one of which
 * was that the seven had never been answered. A fact nobody opens is not a fact.
 *
 * So it sits on the desk, worst first, above the queue rather than inside it: nothing here is
 * answerable, and a row with no buttons among rows with three would read as one you had missed.
 * "Working" lines are kept rather than hidden -- a band that is only ever bad news is one you
 * learn to skip, and then it is no better than the silence it was built to break.
 */
const LOOK = "focus-ring rounded-sm mt-0.5 flex items-center gap-1 self-start text-[12px] text-fg-faint hover:text-fg";

/** How many findings stand open before the rest wait behind a line.
 *
 * The band is sorted worst first, so three is three of the worst. Six of them, each a card the
 * width of the page, filled the first screen of the desk and pushed every decision below the
 * fold -- which inverts the page: the things asking nothing of you were all you could see, and
 * the things waiting on a press were the ones you had to go looking for. */
const STANDING = 3;

export function InsightsBand({ insights }: { insights: Insight[] }) {
  const [all, setAll] = useState(false);

  if (insights.length === 0) return null;

  const blocked = insights.filter((i) => i.severity === "blocked").length;
  const held = insights.length - STANDING;
  const shown = all ? insights : insights.slice(0, STANDING);

  return (
    <section className="flex flex-col gap-2" aria-label="What this noticed">
      <div className="flex items-baseline gap-2">
        <h2 className="m-0 micro">Noticed</h2>
        <span className="font-mono tabular-nums text-[11px] text-fg-faint">
          {blocked > 0 ? `${blocked} not working` : "nothing to decide here"}
        </span>
        {held > 0 && (
          <button
            type="button"
            onClick={() => setAll((v) => !v)}
            className="focus-ring rounded-sm text-[11px] text-fg-faint hover:text-fg"
          >
            {all ? "Show fewer" : `${held} more`}
          </button>
        )}
      </div>

      {shown.map((insight) => {
        const tone = TONE[insight.severity];
        const Icon = tone.icon;
        return (
          <article key={insight.id} className="pane px-3.5 py-3 flex gap-3">
            <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${tone.className}`} aria-hidden />
            <div className="flex flex-col gap-1 min-w-0">
              <h3 className="m-0 text-[14px] font-medium leading-snug text-balance">
                {insight.headline}
                <span className="sr-only"> — {tone.label}</span>
              </h3>
              <p className="m-0 text-[12.5px] text-fg-muted">{insight.detail}</p>
              {insight.href &&
                // A finding about Slack messages has to be able to reach them, and they only
                // exist in Slack -- so an external href goes to macOS rather than being followed
                // in this window, exactly as a card's origin does below it.
                (external(insight.href) ? (
                  <button
                    type="button"
                    onClick={() => void openOutside(insight.href!)}
                    className={LOOK}
                  >
                    {insight.action ?? "Look"}
                    <ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden />
                  </button>
                ) : (
                  <Link href={insight.href} className={LOOK}>
                    {insight.action ?? "Look"}
                    <ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden />
                  </Link>
                ))}
            </div>
          </article>
        );
      })}
    </section>
  );
}
