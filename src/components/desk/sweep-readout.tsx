"use client";

import { AlertTriangle, ChevronRight, X } from "lucide-react";
import type { SweepResult } from "@/domain/desk/sweep";
import { KINDS } from "./kinds";

/**
 * What Refresh actually did.
 *
 * The button used to run eleven queries across the whole library and throw the answer away -- the
 * route returned `{opened, expired, returned, refreshed}` and the page discarded the response, so
 * pressing it changed the list silently or appeared to do nothing at all. There is no honest
 * progress bar to put here either: the sweep is single-digit milliseconds, measured, so animating
 * it would be theatre. This is the other option -- show the work rather than animate it.
 *
 * The rows arrive staggered, which is presentation and not measurement: the sweep has already
 * finished by the time this renders. What the stagger buys is that the eleven sources read as
 * eleven separate questions being asked rather than as a table appearing, and the order is the
 * order they really ran in with the time each really took. The one genuinely slow part is the
 * context lookup, and that gets a live line of its own because it is still going.
 */
export function SweepReadout({ sweep, onDismiss }: { sweep: SweepResult; onDismiss: () => void }) {
  const spoke = sweep.probes.filter((p) => p.found > 0 || p.error);
  const quiet = sweep.probes.filter((p) => p.found === 0 && !p.error);
  const loudest = Math.max(1, ...spoke.map((p) => p.found));

  const tiles = [
    { n: sweep.opened, what: "new on the desk", accent: sweep.opened > 0 },
    { n: sweep.refreshed, what: "still true", accent: false },
    { n: sweep.expired, what: "resolved itself", accent: false },
    { n: sweep.returned, what: "back from a snooze", accent: false },
    ...(sweep.forgotten > 0 ? [{ n: sweep.forgotten, what: "texts forgotten", accent: false }] : []),
  ];

  return (
    <section className="panel rounded-xl p-3.5 flex flex-col gap-3.5" aria-label="What the last refresh did">
      <header className="flex items-baseline gap-2">
        <h2 className="m-0 micro">Last sweep</h2>
        <span className="font-mono tabular-nums text-[11px] text-fg-faint">
          {sweep.probes.length} sources · {sweep.ms} ms
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Hide this"
          className="focus-ring rounded-sm text-fg-faint hover:text-fg"
        >
          <X size={13} aria-hidden />
        </button>
      </header>

      {/* Side by side once there is width for it: four tiles stretched across a 1200px panel are
          four two-digit numbers in a lot of empty space, and the list they belong to was below the
          fold. Stacked on a narrow window, where the panel is the whole column anyway. */}
      <div className="grid gap-3 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-5 lg:items-start">
        {/* The four numbers the sweep changed, large enough to read without looking for them. The
          shape of a desk is in the ratio between them: all refreshed means a quiet morning, a
          column of expiries means things are resolving themselves somewhere else. */}
        <dl className="m-0 grid grid-cols-2 gap-1.5">
          {tiles.map((tile) => (
            <div
              key={tile.what}
              className={`rounded-lg border px-2.5 py-2 ${
                tile.accent ? "border-violet-bright/35 bg-violet-dim" : "border-hairline bg-layer-1"
              }`}
            >
              <dt className="sr-only">{tile.what}</dt>
              <dd
                className={`m-0 font-mono tabular-nums text-[19px] leading-none ${
                  tile.n === 0 ? "text-fg-faint" : tile.accent ? "text-violet-bright" : "text-fg"
                }`}
              >
                {tile.n}
              </dd>
              <p className="m-0 mt-1 text-[11px] leading-tight text-fg-muted">{tile.what}</p>
            </div>
          ))}
        </dl>

        <div className="flex flex-col gap-3">
          {spoke.length > 0 && (
            <ul className="m-0 p-0 list-none flex flex-col gap-1">
              {spoke.map((probe, i) => {
                const { icon: Icon, looksFor } = KINDS[probe.kind];
                const opened = sweep.openedByKind[probe.kind] ?? 0;
                return (
                  <li
                    key={probe.kind}
                    className="sweep-row flex items-center gap-2 rounded-md bg-layer-1 px-2 py-1.5"
                    style={{ animationDelay: `${i * 45}ms` }}
                  >
                    {probe.error ? (
                      <AlertTriangle size={13} className="shrink-0 text-warn" aria-hidden />
                    ) : (
                      <Icon size={13} className="shrink-0 text-fg-faint" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg-muted">
                      {probe.error ? `${looksFor} — this one failed: ${probe.error}` : looksFor}
                    </span>
                    {/* Proportional to the busiest source, so one row having six and another one is
                    visible before either number is read. */}
                    <span className="hidden sm:block h-1 w-16 shrink-0 rounded-full bg-layer-3" aria-hidden>
                      <span
                        className="block h-full rounded-full bg-violet/70"
                        style={{
                          width: `${Math.round((probe.found / loudest) * 100)}%`,
                        }}
                      />
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-[11.5px] text-fg">{probe.found}</span>
                    {opened > 0 && (
                      <span className="shrink-0 rounded border border-violet-bright/35 bg-violet-dim px-1.5 font-mono tabular-nums text-[10.5px] text-violet-bright">
                        {opened} new
                      </span>
                    )}
                    <span className="shrink-0 w-11 text-right font-mono tabular-nums text-[10.5px] text-fg-faint">
                      {probe.ms} ms
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {quiet.length > 0 && (
            /* `details` rather than a state hook: the browser already has this element, it remembers
           nothing between sweeps, and a source that saw nothing is the normal case -- worth being
           able to check, not worth the room. */
            <details className="group/quiet">
              <summary className="focus-ring flex cursor-pointer list-none items-center gap-1 rounded-sm text-[12px] text-fg-faint hover:text-fg-muted">
                <ChevronRight size={12} className="transition-transform group-open/quiet:rotate-90" aria-hidden />
                {quiet.length} {quiet.length === 1 ? "source" : "sources"} looked and saw nothing
              </summary>
              <ul className="m-0 mt-2 p-0 list-none flex flex-wrap gap-1.5">
                {quiet.map((probe) => {
                  const { icon: Icon, label } = KINDS[probe.kind];
                  return (
                    <li
                      key={probe.kind}
                      className="flex items-center gap-1.5 rounded-md border border-hairline px-2 py-1 text-[11.5px] text-fg-faint"
                      title={KINDS[probe.kind].looksFor}
                    >
                      <Icon size={11} aria-hidden />
                      {label}
                    </li>
                  );
                })}
              </ul>
            </details>
          )}

          {sweep.briefing && (
            /* The only slow thing a sweep starts, and the only part of it worth watching: one model
           round trip per new card, so the notes attach themselves over the next half minute. */
            <p className="m-0 flex items-center gap-2 text-[12px] text-fg-muted" role="status">
              <span className="live-dot h-1.5 w-1.5 shrink-0 rounded-full bg-violet-bright" aria-hidden />
              Reading your notes for the {sweep.opened === 1 ? "new card" : `${sweep.opened} new cards`} — a model call each, so
              they fill in as they land.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
