"use client";

import { useCallback, useState } from "react";
import { Check, ClipboardCopy, Loader2, Send } from "lucide-react";
import type { Debriefed, DebriefItem } from "@/domain/debrief/extract";
import { KIND_INTENT } from "@/domain/debrief/extract";
import { Button, PageHeader } from "./ui";

/**
 * Say what happened; get back what it left owing, written.
 *
 * The input is a box because the work it is about happens on a different machine, one whose data
 * cannot leave it. No adaptor can reach that laptop, so the only honest channel is the person,
 * and the only thing worth asking of them is ninety seconds of plain speech at the end of a day.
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

  const read = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/debrief", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ account }),
      });
      const body = (await res.json()) as Debriefed & { error?: string };
      if (!res.ok) {
        setError(body.error ?? "That did not go through");
        return;
      }
      setResult(body);
    } catch {
      setError("That did not go through");
    } finally {
      setBusy(false);
    }
  }, [account]);

  return (
    <div className="w-full max-w-[76rem] mx-auto px-6 lg:px-8 pt-8 flex flex-col gap-6">
      <PageHeader
        title="Debrief"
        meta="What happened today. Say it the way you would say it out loud — this reads it, not grades it."
      />

      <div className="flex flex-col gap-2">
        <textarea
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          rows={7}
          spellCheck={false}
          placeholder="Stood up at 9. Told Priya I'd get her the rollback doc by Thursday. Still waiting on Sam for the ORR sign-off — second time I've asked. Shipped the migration behind the flag."
          className="pane w-full resize-y px-3.5 py-3 text-[13.5px] leading-relaxed focus-ring"
        />
        <div className="flex items-center gap-3">
          <Button variant="primary" icon={busy ? Loader2 : Send} disabled={busy || !account.trim()} onClick={() => void read()}>
            {busy ? "Reading it" : "Read my day"}
          </Button>
          <span className="text-[12px] text-fg-faint">
            Nothing from your work machine is involved — this is your account of it, on your own machine.
          </span>
        </div>
        {error && <p className="m-0 text-[12.5px] text-danger">{error}</p>}
      </div>

      {result && <Readout result={result} />}
    </div>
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

function Line({ item }: { item: DebriefItem }) {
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
