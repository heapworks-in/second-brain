"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import type { ContainerKind } from "@/db/enums";
import { Button, Input, Select } from "./ui";

/**
 * One row that makes any kind of container.
 *
 * It took a single `kind` while projects, areas and resources each had a page of their own.
 * On one page that was three stacked forms competing for the same job, so the kind became a
 * field: one form, one place to type a name, and the kind chosen beside it.
 */
export function NewContainerForm({ kinds }: { kinds: readonly ContainerKind[] }) {
  const router = useRouter();
  const [kind, setKind] = useState<ContainerKind>(kinds[0]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/containers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, name: name.trim() }),
      });
      if (!res.ok) throw new Error(((await res.json()) as { error?: string }).error ?? res.statusText);
      setName("");
      // The sidebar tree lists the active containers of this kind; tell it to refetch.
      window.dispatchEvent(new Event("sb:containers-changed"));
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="flex items-center gap-2"
    >
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={`New ${kind}`}
        className="flex-1 max-w-sm"
      />
      {kinds.length > 1 && (
        <Select aria-label="Kind" className="grow-0 shrink-0 basis-32" value={kind} onChange={(e) => setKind(e.target.value as ContainerKind)}>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </Select>
      )}
      <Button variant="primary" icon={Plus} type="submit" disabled={!name.trim() || busy}>
        Add {kind}
      </Button>
      {error && <span className="text-[12.5px] text-danger">{error}</span>}
    </form>
  );
}
