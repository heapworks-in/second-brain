/**
 * Copies the whole data directory somewhere else, proves the copy, and only then puts it in
 * place. This is the engine behind `scripts/brain.sh set-data-dir <path>`.
 *
 * The move it replaces was one `mv`. Within a volume that is a rename and nothing can go wrong;
 * across one -- which is the whole reason anyone moves 6.8 GB of models in the first place --
 * `mv` is a copy followed by a delete, with no verification in between and no atomicity around
 * either. Interrupt it at 60% and you have part of a data directory in two places and no way to
 * tell which files made it. Everything here exists to make that state unreachable:
 *
 * 1. **Nothing is removed by this script, ever.** It copies, and it leaves the original exactly
 *    where it was. Deleting the old location is the shell's last step, after the server has come
 *    back up against the new one. Until then the original is the live copy and any failure just
 *    means starting it again.
 * 2. **The copy lands in a staging directory beside the target, not on it.** `<target>/../.<name>
 *    .incoming`, promoted with a single `rename` once it is complete and verified -- same volume,
 *    so that promotion is atomic. A half-finished copy is never reachable under the target's own
 *    name, and an interrupted run leaves a dot-directory it will reuse next time rather than a
 *    directory that looks like data.
 * 3. **Every byte is read back.** The hash is taken from the bytes as they stream through the
 *    copy, and compared against a second hash taken by re-reading what landed. Sizes matching is
 *    not the same claim; a short write, a full disk or a flaky cable all produce a file of the
 *    right length often enough to be worth refusing to assume.
 * 4. **The database is opened, not just copied.** `verifyDatabaseFile` is the same check the
 *    backup job runs -- `integrity_check`, `foreign_key_check`, and real queries against the FTS
 *    and vector indexes -- because a file that hashes correctly is a faithful copy of whatever it
 *    was, which is not yet a promise that it is sound.
 * 5. **It can be run again.** A file already in staging with the right size and hash is left
 *    alone, so a run interrupted at 6 GB does not re-copy the 6 GB.
 *
 * Usage: `npx tsx src/scripts/move-data.ts <source> <target>`
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { verifyDatabaseFile } from "@/db/safety";

/** Refused before anything was touched: a bad pair of paths, a target that is not empty, not
 * enough room. Its own class so the CLI can print it as a plain refusal rather than a crash, and
 * so the tests can tell a refusal apart from a bug. */
export class MoveRefused extends Error {}

export interface Entry {
  /** Path relative to the root being copied. */
  rel: string;
  kind: "dir" | "file" | "link";
  size: number;
  mode: number;
  mtimeMs: number;
  /** Where a symlink points, copied verbatim and never followed: a link into the old directory
   * is the caller's business to fix, and resolving it here would silently inline whatever it
   * pointed at -- including, for a link to the models directory, several gigabytes. */
  target?: string;
}

export interface Plan {
  source: string;
  target: string;
  staging: string;
}

/** How much more room than the source needs to be free at the target before starting: a copy
 * that fills the destination volume to the last byte leaves a machine that cannot write its own
 * log, and the margin also covers the filesystem overhead a file-by-file copy pays. */
const HEADROOM = 1.02;

export function planMove(source: string, target: string): Plan {
  const src = path.resolve(source);
  const tgt = path.resolve(target);
  if (!fs.existsSync(src)) throw new MoveRefused(`nothing to move: ${src} does not exist`);
  if (!fs.statSync(src).isDirectory()) throw new MoveRefused(`not a directory: ${src}`);
  if (src === tgt) throw new MoveRefused(`${tgt} is already the data directory`);
  if (contains(src, tgt)) throw new MoveRefused(`refusing: ${tgt} is inside ${src}`);
  if (contains(tgt, src)) throw new MoveRefused(`refusing: ${src} is inside ${tgt}`);
  if (fs.existsSync(tgt)) {
    if (!fs.statSync(tgt).isDirectory()) throw new MoveRefused(`refusing: ${tgt} exists and is not a directory`);
    if (fs.readdirSync(tgt).length > 0) throw new MoveRefused(`refusing: ${tgt} is not empty`);
  }
  return { source: src, target: tgt, staging: path.join(path.dirname(tgt), `.${path.basename(tgt)}.incoming`) };
}

/** Textual containment, with the separator appended so `/data` is not treated as containing
 * `/database`. Textual rather than `realpath`-based because the target usually does not exist
 * yet -- the symlink question it cannot answer is covered by the copy itself, which never
 * follows one. */
function contains(outer: string, inner: string): boolean {
  const withSep = outer.endsWith(path.sep) ? outer : outer + path.sep;
  return inner.startsWith(withSep);
}

export function scan(root: string): { entries: Entry[]; skipped: string[] } {
  const entries: Entry[] = [];
  const skipped: string[] = [];
  const walk = (dir: string) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = path.join(dir, item.name);
      const rel = path.relative(root, abs);
      if (item.isSymbolicLink()) {
        entries.push({ rel, kind: "link", size: 0, mode: 0, mtimeMs: 0, target: fs.readlinkSync(abs) });
      } else if (item.isDirectory()) {
        const st = fs.statSync(abs);
        entries.push({ rel, kind: "dir", size: 0, mode: st.mode, mtimeMs: st.mtimeMs });
        walk(abs);
      } else if (item.isFile()) {
        const st = fs.statSync(abs);
        entries.push({ rel, kind: "file", size: st.size, mode: st.mode, mtimeMs: st.mtimeMs });
      } else {
        // A socket or a fifo is not data and cannot be copied faithfully. Named rather than
        // passed over, so nobody has to wonder later whether the copy was complete.
        skipped.push(rel);
      }
    }
  };
  walk(root);
  return { entries, skipped };
}

/** Copies one file and returns the hash of what was read on the way through, so proving the copy
 * later costs one extra read rather than three: the alternative -- hash the source, copy it, hash
 * both again -- reads every byte twice before anything has been verified. */
export function copyAndHash(
  src: string,
  dest: string,
  onBytes: (delta: number) => void = () => {},
): { bytes: number; hash: string } {
  const hash = crypto.createHash("sha256");
  const buf = Buffer.allocUnsafe(1 << 20);
  const from = fs.openSync(src, "r");
  let bytes = 0;
  try {
    const to = fs.openSync(dest, "w");
    try {
      for (;;) {
        const n = fs.readSync(from, buf, 0, buf.length, null);
        if (n === 0) break;
        hash.update(buf.subarray(0, n));
        let written = 0;
        while (written < n) written += fs.writeSync(to, buf, written, n - written);
        bytes += n;
        // Reported per chunk rather than per file: the models are gigabytes each, so a
        // file-granular progress line sits silent for minutes on a slow disk and reads as hung.
        onBytes(n);
      }
      fs.fsyncSync(to);
    } finally {
      fs.closeSync(to);
    }
  } finally {
    fs.closeSync(from);
  }
  return { bytes, hash: hash.digest("hex") };
}

export function hashFile(file: string): string {
  const hash = crypto.createHash("sha256");
  const buf = Buffer.allocUnsafe(1 << 20);
  const fd = fs.openSync(file, "r");
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      hash.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

export interface CopyReport {
  copied: number;
  skipped: number;
  bytes: number;
  /** sha256 per file, by relative path, taken from the bytes as they were written. */
  hashes: Map<string, string>;
}

/**
 * Lays `entries` down under `staging`. A file already there with the same size and the same hash
 * is left alone and counted as skipped, which is what makes an interrupted run cheap to repeat;
 * anything else is written over, because a file of the right name and the wrong contents is the
 * one thing a resumed copy must not keep.
 */
export function copyTree(
  entries: Entry[],
  source: string,
  staging: string,
  onProgress: (done: number, total: number) => void = () => {},
): CopyReport {
  const report: CopyReport = { copied: 0, skipped: 0, bytes: 0, hashes: new Map() };
  const total = entries.reduce((n, e) => n + e.size, 0);
  fs.mkdirSync(staging, { recursive: true });
  for (const entry of entries) {
    const from = path.join(source, entry.rel);
    const to = path.join(staging, entry.rel);
    if (entry.kind === "dir") {
      fs.mkdirSync(to, { recursive: true });
      continue;
    }
    if (entry.kind === "link") {
      fs.rmSync(to, { force: true });
      fs.symlinkSync(entry.target!, to);
      continue;
    }
    const already = fs.existsSync(to) && fs.statSync(to).size === entry.size ? hashFile(to) : null;
    const settled = already !== null && already === hashFile(from) ? already : null;
    if (settled) {
      report.hashes.set(entry.rel, settled);
      report.skipped += 1;
      report.bytes += entry.size;
    } else {
      let inFlight = 0;
      const { bytes, hash } = copyAndHash(from, to, (delta) => {
        inFlight += delta;
        onProgress(report.bytes + inFlight, total);
      });
      report.hashes.set(entry.rel, hash);
      report.copied += 1;
      report.bytes += bytes;
    }
    fs.chmodSync(to, entry.mode & 0o7777);
    fs.utimesSync(to, new Date(entry.mtimeMs), new Date(entry.mtimeMs));
    onProgress(report.bytes, total);
  }
  // Directory times last: copying files into a directory moves its mtime, so setting them while
  // walking would leave every directory stamped with the time of the copy.
  for (const entry of entries.filter((e) => e.kind === "dir").reverse()) {
    const to = path.join(staging, entry.rel);
    fs.chmodSync(to, entry.mode & 0o7777);
    fs.utimesSync(to, new Date(entry.mtimeMs), new Date(entry.mtimeMs));
  }
  return report;
}

/** Reads back every file that was written and compares it against the hash taken on the way in.
 * Returns one line per problem; empty means the copy is faithful. */
export function verifyTree(entries: Entry[], staging: string, hashes: Map<string, string>): string[] {
  const problems: string[] = [];
  for (const entry of entries) {
    const at = path.join(staging, entry.rel);
    if (entry.kind === "dir") {
      if (!fs.existsSync(at) || !fs.statSync(at).isDirectory()) problems.push(`missing directory: ${entry.rel}`);
      continue;
    }
    if (entry.kind === "link") {
      if (!fs.lstatSync(at).isSymbolicLink() || fs.readlinkSync(at) !== entry.target) {
        problems.push(`symlink did not survive: ${entry.rel}`);
      }
      continue;
    }
    if (!fs.existsSync(at)) {
      problems.push(`missing: ${entry.rel}`);
      continue;
    }
    const size = fs.statSync(at).size;
    if (size !== entry.size) {
      problems.push(`${entry.rel}: ${size} bytes, expected ${entry.size}`);
      continue;
    }
    const expected = hashes.get(entry.rel);
    if (!expected) {
      problems.push(`${entry.rel}: nothing was recorded for it`);
      continue;
    }
    if (hashFile(at) !== expected) problems.push(`${entry.rel}: contents differ from the original`);
  }
  return problems;
}

/** Free bytes where `dir` will be written. Walks up to the first ancestor that exists, since the
 * target itself usually does not yet. */
export function freeSpaceAt(dir: string): number {
  let at = dir;
  while (!fs.existsSync(at)) {
    const up = path.dirname(at);
    if (up === at) break;
    at = up;
  }
  const fsStat = fs.statfsSync(at);
  return Number(fsStat.bsize) * Number(fsStat.bavail);
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${bytes} B`;
}

function say(message: string): void {
  process.stderr.write(`${message}\n`);
}

export function main(argv: string[]): number {
  const [source, target] = argv;
  if (!source || !target) {
    say("usage: npx tsx src/scripts/move-data.ts <source> <target>");
    return 2;
  }

  let plan: Plan;
  try {
    plan = planMove(source, target);
  } catch (err) {
    say(err instanceof MoveRefused ? err.message : String(err));
    return 2;
  }

  const { entries, skipped } = scan(plan.source);
  const bytes = entries.reduce((n, e) => n + e.size, 0);
  const files = entries.filter((e) => e.kind === "file").length;
  for (const name of skipped) say(`skipping ${name}: not a file, a directory or a symlink`);

  const free = freeSpaceAt(plan.target);
  if (free < bytes * HEADROOM) {
    say(`refusing: ${formatBytes(bytes)} to copy, only ${formatBytes(free)} free at ${plan.target}`);
    return 2;
  }
  say(`copying ${files} files, ${formatBytes(bytes)}, to ${plan.target}`);
  if (fs.existsSync(plan.staging)) say(`picking up where an earlier attempt left off in ${plan.staging}`);

  // Anything from here on has a staging directory to clean up. The original is untouched by all
  // of it, so a failure means the caller restarts against where the data already is.
  try {
    let lastSaid = 0;
    const report = copyTree(entries, plan.source, plan.staging, (done, total) => {
      const percent = total === 0 ? 100 : Math.floor((done / total) * 100);
      if (percent >= lastSaid + 5) {
        lastSaid = percent;
        say(`  ${percent}% — ${formatBytes(done)} of ${formatBytes(total)}`);
      }
    });
    say(`copied ${report.copied} files${report.skipped ? `, ${report.skipped} already there` : ""}; reading it back`);

    const problems = verifyTree(entries, plan.staging, report.hashes);
    if (problems.length > 0) {
      say(`the copy does not match the original:`);
      for (const problem of problems.slice(0, 20)) say(`  ${problem}`);
      if (problems.length > 20) say(`  ...and ${problems.length - 20} more`);
      say(`nothing was moved; ${plan.source} is untouched. The part-copy is at ${plan.staging}.`);
      return 1;
    }

    const db = path.join(plan.staging, "brain.db");
    if (fs.existsSync(db)) {
      const check = verifyDatabaseFile(db);
      if (!check.ok) {
        say(`the copied database does not open soundly: ${check.problems.join("; ")}`);
        say(`nothing was moved; ${plan.source} is untouched. The part-copy is at ${plan.staging}.`);
        return 1;
      }
      say("the copied database opens, and its indexes answer");
    }

    // One rename, on the volume the copy already lives on, so there is no moment where the
    // target holds half a data directory.
    fs.renameSync(plan.staging, plan.target);
  } catch (err) {
    say(`the copy failed: ${err instanceof Error ? err.message : String(err)}`);
    say(`nothing was moved; ${plan.source} is untouched. Run it again to pick up where it stopped.`);
    return 1;
  }

  say(`${plan.target} now holds a verified copy of ${plan.source}`);
  return 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  process.exit(main(process.argv.slice(2)));
}
