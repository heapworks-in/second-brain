import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { openDatabase } from "@/db/client";
import { MoveRefused, copyTree, main, planMove, scan, verifyTree } from "./move-data";

const made: string[] = [];
function tmp(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `sb-move-${name}-`));
  made.push(dir);
  return dir;
}

/** A data directory with the shapes the real one has: a nested tree, a file big enough to cross
 * the copier's buffer, a symlink, and an empty directory. */
function seed(root: string): void {
  fs.mkdirSync(path.join(root, "models", "whisper"), { recursive: true });
  fs.mkdirSync(path.join(root, "logs"), { recursive: true });
  fs.writeFileSync(path.join(root, "activity-token"), "sekrit");
  fs.writeFileSync(path.join(root, "models", "whisper", "big.bin"), Buffer.alloc((1 << 20) + 7, 9));
  fs.writeFileSync(path.join(root, "logs", "app.log"), "hello\n");
  fs.symlinkSync("../activity-token", path.join(root, "logs", "token-link"));
}

afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("planMove", () => {
  it("refuses a target inside the source, which would copy the data into itself", () => {
    const source = tmp("src");
    expect(() => planMove(source, path.join(source, "inner"))).toThrow(MoveRefused);
  });

  it("refuses a source inside the target", () => {
    const outer = tmp("outer");
    const inner = path.join(outer, "data");
    fs.mkdirSync(inner);
    expect(() => planMove(inner, outer)).toThrow(MoveRefused);
  });

  it("does not mistake a sibling with a shared prefix for a nested one", () => {
    const parent = tmp("siblings");
    const source = path.join(parent, "data");
    fs.mkdirSync(source);
    expect(() => planMove(source, path.join(parent, "database"))).not.toThrow();
  });

  it("refuses a target that already holds something, and accepts an empty directory", () => {
    const source = tmp("src");
    const target = tmp("dst");
    expect(() => planMove(source, target)).not.toThrow();
    fs.writeFileSync(path.join(target, "something"), "x");
    expect(() => planMove(source, target)).toThrow(/not empty/);
  });

  it("stages beside the target rather than inside it, so the promotion is a rename on one volume", () => {
    const source = tmp("src");
    const parent = tmp("parent");
    const plan = planMove(source, path.join(parent, "brain"));
    expect(path.dirname(plan.staging)).toBe(parent);
    expect(plan.staging).not.toBe(plan.target);
  });
});

describe("copyTree and verifyTree", () => {
  it("reproduces the tree, symlinks unfollowed, and says so", () => {
    const source = tmp("src");
    seed(source);
    const staging = path.join(tmp("dst"), "incoming");
    const { entries } = scan(source);
    const report = copyTree(entries, source, staging);

    expect(verifyTree(entries, staging, report.hashes)).toEqual([]);
    expect(fs.readFileSync(path.join(staging, "logs", "app.log"), "utf8")).toBe("hello\n");
    expect(fs.lstatSync(path.join(staging, "logs", "token-link")).isSymbolicLink()).toBe(true);
    expect(fs.readlinkSync(path.join(staging, "logs", "token-link"))).toBe("../activity-token");
    expect(fs.statSync(path.join(staging, "models", "whisper", "big.bin")).size).toBe((1 << 20) + 7);
    expect(report.copied).toBe(3);
  });

  /** The reason the hash is taken at all: a file of the right length is the failure mode a size
   *  check cannot see, and it is what a short write or a flaky cable actually produces. */
  it("catches a file of the right size whose contents are wrong", () => {
    const source = tmp("src");
    seed(source);
    const staging = path.join(tmp("dst"), "incoming");
    const { entries } = scan(source);
    const report = copyTree(entries, source, staging);

    fs.writeFileSync(path.join(staging, "logs", "app.log"), "hellp\n");
    expect(verifyTree(entries, staging, report.hashes)).toEqual(["logs/app.log: contents differ from the original"]);
  });

  it("notices a file that went missing from the copy", () => {
    const source = tmp("src");
    seed(source);
    const staging = path.join(tmp("dst"), "incoming");
    const { entries } = scan(source);
    const report = copyTree(entries, source, staging);

    fs.rmSync(path.join(staging, "activity-token"));
    expect(verifyTree(entries, staging, report.hashes)).toEqual(["missing: activity-token"]);
  });

  it("leaves a file that is already there and correct, and replaces one that is not", () => {
    const source = tmp("src");
    seed(source);
    const staging = path.join(tmp("dst"), "incoming");
    const { entries } = scan(source);
    copyTree(entries, source, staging);
    fs.writeFileSync(path.join(staging, "logs", "app.log"), "wrong\n");

    const again = copyTree(entries, source, staging);
    expect(again.skipped).toBe(2);
    expect(again.copied).toBe(1);
    expect(fs.readFileSync(path.join(staging, "logs", "app.log"), "utf8")).toBe("hello\n");
  });
});

describe("move-data end to end", () => {
  it("promotes a verified copy and leaves the original exactly where it was", () => {
    const source = tmp("src");
    seed(source);
    openDatabase(path.join(source, "brain.db")).$client.close();
    const target = path.join(tmp("dst"), "brain-data");

    expect(main([source, target])).toBe(0);

    expect(fs.existsSync(path.join(source, "brain.db"))).toBe(true);
    expect(fs.readFileSync(path.join(target, "logs", "app.log"), "utf8")).toBe("hello\n");
    expect(fs.existsSync(path.join(target, "brain.db"))).toBe(true);
    // The staging directory is gone because it became the target, not because it was deleted.
    expect(fs.existsSync(path.join(path.dirname(target), ".brain-data.incoming"))).toBe(false);
  });

  it("refuses rather than half-moving when the target is occupied", () => {
    const source = tmp("src");
    seed(source);
    const target = tmp("dst");
    fs.writeFileSync(path.join(target, "occupied"), "x");

    expect(main([source, target])).toBe(2);
    expect(fs.existsSync(path.join(source, "activity-token"))).toBe(true);
    expect(fs.existsSync(path.join(target, "logs"))).toBe(false);
  });
});
