"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, ClipboardCopy, History, Loader2, Mic, Send, Square, Users } from "lucide-react";
import type { Debriefed, DebriefedItem } from "@/domain/debrief/extract";
import { KIND_INTENT } from "@/domain/debrief/extract";
import type { MeetingPrep } from "@/domain/debrief/prep";
import { PREP_INTENT } from "@/domain/debrief/prep";
import type { Thread } from "@/domain/debrief/store";
import { clock, useDictation } from "./debrief/use-dictation";
import { Button, PageHeader } from "./ui";

/**
 * Say what happened; get back what it left owing, written.
 *
 * The input is a microphone because the work it is about happens on a different machine, one
 * whose data cannot leave it. No adaptor can reach that laptop, so the only honest channel is the
 * person, and the only thing worth asking of them is ninety seconds of plain speech at the end of
 * a day -- which is a thing somebody does, where typing it is a thing somebody means to do.
 *
 * What comes back is deliberately not a list. A list is what this system already produced too
 * much of -- the desk noticed eleven kinds of thing and asked about all of them, and across 810
 * sweeps nothing was ever decided. Here the message is already written: the reply to the person
 * waiting, the chase, the update. The person reads it, and retypes it over there.
 */
export function DebriefScreen() {
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Debriefed | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [prep, setPrep] = useState<MeetingPrep[]>([]);
  const [prepping, setPrepping] = useState(false);

  // Spoken text joins what is already in the box rather than replacing it: a dictation in two
  // goes, or a line typed and then a sentence said, is a normal way to use this.
  const dictation = useDictation(
    useCallback((text: string) => setAccount((prior) => (prior.trim() ? `${prior.trim()} ${text}` : text)), []),
  );

  // Bumped after a read, because this debrief is now part of the memory and may have closed a
  // thread that was open a minute ago.
  const [reread, setReread] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/debrief", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const body = (await res.json()) as { threads: Thread[]; prep: MeetingPrep[] };
        setThreads(body.threads);
        setPrep(body.prep);
      } catch {
        /* the page is still usable with no memory shown */
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [reread]);

  const brief = useCallback(async (debriefId: number) => {
    setPrepping(true);
    setPrep([]);
    try {
      const res = await fetch("/api/debrief/prep", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ debriefId }),
      });
      if (res.ok) setPrep(((await res.json()) as { meetings: MeetingPrep[] }).meetings);
    } catch {
      /* the day is still answered; only the briefings are missing */
    } finally {
      setPrepping(false);
    }
  }, []);

  const read = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/debrief", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ account }),
      });
      const body = (await res.json()) as Debriefed & { debriefId?: number; error?: string };
      if (!res.ok) {
        setError(body.error ?? "That did not go through");
        return;
      }
      setResult(body);
      setReread((n) => n + 1);
      // The briefings are their own request. They take as long again as the day did, and holding
      // the drafts back for them would mean staring at nothing for forty seconds instead of
      // reading for twenty.
      if (body.upcoming.length > 0 && body.debriefId) void brief(body.debriefId);
    } catch {
      setError("That did not go through");
    } finally {
      setBusy(false);
    }
  }, [account, brief]);

  const recording = dictation.state === "recording";
  const reading = dictation.state === "reading";

  return (
    <div className="w-full max-w-[76rem] mx-auto px-6 lg:px-8 pt-8 flex flex-col gap-6">
      <PageHeader
        title="Debrief"
        meta="What happened today. Say it the way you would say it out loud — this reads it, not grades it."
      />

      {threads.length > 0 && <Memory threads={threads} />}

      <div className="flex flex-col gap-2">
        <textarea
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          rows={7}
          spellCheck={false}
          placeholder="Stood up at 9. Told Priya I'd get her the rollback doc by Thursday. Still waiting on Sam for the ORR sign-off — second time I've asked. Shipped the migration behind the flag."
          className="pane w-full resize-y px-3.5 py-3 text-[13.5px] leading-relaxed focus-ring"
        />
        <div className="flex items-center gap-3 flex-wrap">
          {dictation.supported && (
            <Button
              variant={recording ? "danger" : "secondary"}
              icon={reading ? Loader2 : recording ? Square : Mic}
              disabled={reading || busy}
              onClick={() => (recording ? dictation.stop() : dictation.start())}
            >
              {reading ? "Writing it down" : recording ? `Stop · ${clock(dictation.seconds)}` : "Say it"}
            </Button>
          )}
          <Button variant="primary" icon={busy ? Loader2 : Send} disabled={busy || recording || !account.trim()} onClick={() => void read()}>
            {busy ? "Reading it" : "Read my day"}
          </Button>
          <span className="text-[12px] text-fg-faint">
            {recording
              ? "Talking. The audio is read on this machine and deleted straight after."
              : "Nothing from your work machine is involved — this is your account of it, on your own machine."}
          </span>
        </div>
        {(error || dictation.error) && <p className="m-0 text-[12.5px] text-danger">{error ?? dictation.error}</p>}
      </div>

      {(prep.length > 0 || prepping) && <Tomorrow meetings={prep} busy={prepping} />}

      {result && <Readout result={result} />}
    </div>
  );
}

/** What earlier days left open, before anything is said tonight.
 *
 *  Shown rather than kept behind the model, for two reasons. Memory that only surfaces inside a
 *  draft is memory nobody can check -- and this is also the list of what is worth mentioning
 *  tonight, which is the hardest part of giving a debrief from a standing start. */
function Memory({ threads }: { threads: Thread[] }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="m-0 micro flex items-center gap-1.5">
        <History className="size-3" aria-hidden />
        Still open from earlier days
      </h2>
      <div className="grid gap-1.5 lg:grid-cols-2">
        {threads.map((thread) => {
          const last = thread.mentions[thread.mentions.length - 1];
          return (
            <div key={`${thread.kind}-${thread.person}`} className="pane px-3.5 py-2.5 flex flex-col gap-1">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[11px] text-fg-faint">{KIND_INTENT[thread.kind].label}</span>
                <span className="text-[11px] text-fg-muted">{thread.person}</span>
                <span className="flex-1" />
                <span className="text-[11px] text-warn">
                  {thread.mentions.length > 1 ? `${thread.mentions.length}× since ` : "since "}
                  {thread.mentions[0].at.slice(0, 10)}
                </span>
              </div>
              <p className="m-0 text-[13px] leading-snug">{last.what}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** What you walk into tomorrow with.
 *
 *  Above the day's own readout, and still here in the morning, because by then the day it came
 *  out of is finished and this is the only part of the page that is still work. */
function Tomorrow({ meetings, busy }: { meetings: MeetingPrep[]; busy: boolean }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="m-0 micro flex items-center gap-1.5">
        {busy ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Users className="size-3" aria-hidden />}
        {busy ? "Reading what is coming" : "What you walk in with"}
      </h2>
      <div className="grid gap-1.5 lg:grid-cols-2">
        {meetings.map((meeting, i) => (
          <div key={`${meeting.meeting}-${i}`} className="pane px-3.5 py-3 flex flex-col gap-2.5">
            <p className="m-0 text-[13.5px] font-medium leading-snug">{meeting.meeting}</p>
            {meeting.opener && <Copyable text={meeting.opener} />}
            {meeting.lines.length > 0 && (
              <ul className="m-0 p-0 list-none flex flex-col gap-1.5">
                {meeting.lines.map((line, j) => (
                  <li key={j} className="flex gap-2 text-[13px] leading-snug">
                    <span className="font-mono text-[10.5px] text-fg-faint shrink-0 w-10 pt-px">{PREP_INTENT[line.kind].label}</span>
                    <span>{line.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function Readout({ result }: { result: Debriefed }) {
  const drafts = result.items.filter((i) => i.draft);
  const rest = result.items.filter((i) => !i.draft);
  return (
    <div className="flex flex-col gap-6">
      {result.update && (
        <section className="flex flex-col gap-2">
          <h2 className="m-0 micro">Your update, written</h2>
          <Copyable text={result.update} />
        </section>
      )}

      {drafts.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="m-0 micro">Messages to send</h2>
          <div className="grid gap-1.5 lg:grid-cols-2">
            {drafts.map((item, i) => (
              <Line key={`${item.what}-${i}`} item={item} />
            ))}
          </div>
        </section>
      )}

      {rest.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="m-0 micro">Also in there</h2>
          <div className="grid gap-1.5 lg:grid-cols-2">
            {rest.map((item, i) => (
              <Line key={`${item.what}-${i}`} item={item} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** "the third time", counted over the rows rather than asked of the model -- which is the point of
 *  keeping the rows, and also the one figure a model reliably inflates. */
export function ordinal(n: number): string {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
}

function Line({ item }: { item: DebriefedItem }) {
  const [kept, setKept] = useState(false);
  const [busy, setBusy] = useState(false);
  const intent = KIND_INTENT[item.kind];

  const keep = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/debrief", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          what: item.what,
          person: item.person,
          owed: item.kind === "owed",
          // The draft rides along as the task's notes, so the message survives this page: the
          // point of writing it is that it is there when you are next at the other laptop.
          notes: [item.draft, item.by ? `Said: ${item.by}` : ""].filter(Boolean).join("\n\n"),
        }),
      });
      if (res.ok) setKept(true);
    } finally {
      setBusy(false);
    }
  }, [item]);

  return (
    <div className="pane px-3.5 py-3 flex flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <span className="font-mono text-[11px] text-fg-faint">{intent.label}</span>
        {item.person && <span className="text-[11px] text-fg-muted">{item.person}</span>}
        <span className="flex-1" />
        {item.times > 1 && (
          <span className="text-[11px] text-danger" title={item.since ? `First raised ${item.since}` : undefined}>
            {ordinal(item.times)} time
          </span>
        )}
        {item.by && <span className="text-[11px] text-warn">{item.by}</span>}
      </div>
      <p className="m-0 text-[13.5px] leading-snug">{item.what}</p>
      {item.draft && <Copyable text={item.draft} />}
      {intent.mine && (
        <div className="mt-auto">
          <Button size="sm" variant="ghost" icon={Check} disabled={busy || kept} onClick={() => void keep()}>
            {kept ? "On your list" : "Keep it"}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The message, and the one action that matters for it: onto the clipboard, because the place it
 *  has to be typed is a machine this one cannot reach. */
function Copyable({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-md border border-hairline bg-layer-2 px-3 py-2.5 flex flex-col gap-2">
      <p className="m-0 text-[13px] leading-relaxed whitespace-pre-wrap">{text}</p>
      <div>
        <Button
          size="sm"
          variant="ghost"
          icon={copied ? Check : ClipboardCopy}
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(
              () => setCopied(true),
              () => setCopied(false),
            );
          }}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}
