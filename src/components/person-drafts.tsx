"use client";

import { useCallback, useState } from "react";
import { Check, Search, X } from "lucide-react";
import type { PersonDraftDTO } from "@/lib/dto";
import { Button, Input, Textarea } from "./ui";

/** What the sheet lets you change before you keep somebody. */
type Edits = { name: string; title: string; team: string; organization: string; profile: string };

function editsOf(d: PersonDraftDTO): Edits {
  return { name: d.name, title: d.title, team: d.team, organization: d.organization, profile: d.profile };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function day(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/**
 * People this noticed in a source, drafted for you to correct.
 *
 * The draft is the whole point: a name pulled off a handle is usually nearly right and never
 * quite right -- `northwind-tom` is a person called Tom at a company called Northwind, and only
 * you know his surname or what he does. So every field is already filled in and every field is
 * editable, and the two answers are keep or throw away. Nothing here enters the roster, the
 * pickers or the mention list until you press Save.
 *
 * It sits on `/people` rather than on the desk because a roster entry is reference data, not a
 * decision: the desk's contract is that every card can be answered in one press, and this one
 * wants a sentence typed into it first.
 */
export function PersonDrafts({ initial }: { initial: PersonDraftDTO[] }) {
  const [drafts, setDrafts] = useState(initial);
  const [edits, setEdits] = useState<Record<number, Edits>>(() => Object.fromEntries(initial.map((d) => [d.id, editsOf(d)])));
  const [busy, setBusy] = useState<number | "look" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const settle = useCallback((next: PersonDraftDTO[]) => {
    setDrafts(next);
    setEdits((prev) => Object.fromEntries(next.map((d) => [d.id, prev[d.id] ?? editsOf(d)])));
  }, []);

  const look = useCallback(async () => {
    setBusy("look");
    setError(null);
    try {
      const res = await fetch("/api/people/drafts", { method: "POST" });
      if (!res.ok) {
        setError("Could not look just now");
        return;
      }
      settle(((await res.json()) as { drafts: PersonDraftDTO[] }).drafts);
    } catch {
      setError("Could not look just now");
    } finally {
      setBusy(null);
    }
  }, [settle]);

  const save = useCallback(
    async (d: PersonDraftDTO) => {
      const patch = edits[d.id];
      if (!patch || !patch.name.trim()) {
        setError("A name is the one thing this cannot guess");
        return;
      }
      setBusy(d.id);
      setError(null);
      try {
        // One request: the corrections and the decision to keep them. Two would leave a draft
        // edited but still drafted if the second failed.
        const res = await fetch(`/api/people/${d.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...patch, confirm: true }),
        });
        if (!res.ok) {
          setError("That did not save");
          return;
        }
        setDrafts((list) => list.filter((x) => x.id !== d.id));
      } catch {
        setError("That did not save");
      } finally {
        setBusy(null);
      }
    },
    [edits],
  );

  const discard = useCallback(async (d: PersonDraftDTO) => {
    setBusy(d.id);
    setError(null);
    try {
      const res = await fetch(`/api/people/${d.id}`, { method: "DELETE" });
      if (!res.ok) {
        setError("That did not go through");
        return;
      }
      setDrafts((list) => list.filter((x) => x.id !== d.id));
    } catch {
      setError("That did not go through");
    } finally {
      setBusy(null);
    }
  }, []);

  const field = (id: number, key: keyof Edits, value: string) =>
    setEdits((prev) => ({ ...prev, [id]: { ...(prev[id] ?? { name: "", title: "", team: "", organization: "", profile: "" }), [key]: value } }));

  return (
    <section className="flex flex-col gap-3" aria-label="Drafted people">
      <div className="flex items-center gap-3">
        <h2 className="m-0 text-[15px] font-medium">
          {drafts.length === 0 ? "Nobody new to look at" : `${drafts.length} ${drafts.length === 1 ? "person" : "people"} drafted for you`}
        </h2>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" icon={Search} disabled={busy === "look"} onClick={() => void look()}>
          Look again
        </Button>
      </div>

      {drafts.length === 0 ? (
        <p className="m-0 text-[12.5px] text-fg-muted">
          Everyone seen in a source so far is either saved or thrown away. New handles are drafted on the next sweep.
        </p>
      ) : (
        <div className="pane overflow-hidden">
          {drafts.map((d) => {
            const e = edits[d.id] ?? editsOf(d);
            const working = busy === d.id;
            return (
              <div key={d.id} className="hairline-row flex flex-col gap-3 px-4 py-3.5">
                {/* The evidence first: it is the reason the rest of the row exists. */}
                <p className="m-0 text-[12.5px] text-fg-muted">
                  <span className="font-mono text-[11.5px] text-violet-bright">@{d.evidence?.handle ?? d.sourceRef}</span>
                  {d.evidence && (
                    <>
                      {" — seen "}
                      <span className="font-mono tabular-nums">{d.evidence.seen}</span>
                      {d.evidence.seen === 1 ? " time" : " times"}
                      {d.evidence.channels.length > 0 && ` in ${d.evidence.channels.join(", ")}`}
                      {", last on "}
                      {day(d.evidence.lastSeen)}
                    </>
                  )}
                </p>

                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <label className="flex flex-col gap-1">
                    <span className="micro">Name</span>
                    <Input size="sm" value={e.name} onChange={(ev) => field(d.id, "name", ev.target.value)} placeholder="Their name" />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="micro">What they do</span>
                    <Input size="sm" value={e.title} onChange={(ev) => field(d.id, "title", ev.target.value)} placeholder="Only you know this" />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="micro">Team</span>
                    <Input size="sm" value={e.team} onChange={(ev) => field(d.id, "team", ev.target.value)} placeholder="Optional" />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="micro">Organisation</span>
                    <Input size="sm" value={e.organization} onChange={(ev) => field(d.id, "organization", ev.target.value)} placeholder="Optional" />
                  </label>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="micro">Description — drafted from what was seen, yours to rewrite</span>
                  <Textarea size="sm" rows={2} value={e.profile} onChange={(ev) => field(d.id, "profile", ev.target.value)} />
                </label>

                <div className="flex items-center gap-2">
                  <Button size="sm" variant="primary" icon={Check} disabled={working} onClick={() => void save(d)}>
                    Save {e.name.trim() || "them"}
                  </Button>
                  <Button size="sm" variant="ghost" icon={X} disabled={working} onClick={() => void discard(d)}>
                    Not a person I keep
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {error && <p className="m-0 text-[12.5px] text-danger">{error}</p>}
    </section>
  );
}
