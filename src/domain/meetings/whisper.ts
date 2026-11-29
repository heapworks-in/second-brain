import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { SAMPLE_RATE } from "./live";
import { parseWhisperJson, segmentsToText, type Segment } from "./transcript";

const run = promisify(execFile);

/** Kept out of `transcript.ts` on purpose: that file is imported by the meeting pages for its
 *  `Segment` type, and a module that reaches for `node:child_process` has no business in a
 *  bundle headed for a browser. This is the half that shells out. */

/** A medium-model pass over an hour of audio is minutes, not seconds. */
export const WHISPER_TIMEOUT_MS = 2 * 60 * 60 * 1000;
export const FFMPEG_TIMEOUT_MS = 30 * 60 * 1000;

/** True when the file is already what whisper wants: 16 kHz mono 16-bit PCM in a RIFF wrapper. */
export function isWhisperReadyWav(file: string): boolean {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, "r");
    const head = Buffer.alloc(44);
    if (fs.readSync(fd, head, 0, 44, 0) < 44) return false;
    if (head.toString("latin1", 0, 4) !== "RIFF" || head.toString("latin1", 8, 12) !== "WAVE") return false;
    return head.readUInt16LE(20) === 1 && head.readUInt16LE(22) === 1 && head.readUInt32LE(24) === SAMPLE_RATE && head.readUInt16LE(34) === 16;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export interface WhisperRun {
  /** Path to `whisper-cli`. */
  whisper: string;
  /** The ggml model file to run. */
  model: string;
  /** Only needed when the audio is not already 16 kHz mono PCM. Missing throws, rather than
   *  handing whisper something it will mis-transcribe into confident nonsense. */
  ffmpeg?: string | null;
  whisperTimeoutMs?: number;
  ffmpegTimeoutMs?: number;
}

/**
 * One file in, segments out: convert if it needs converting, run whisper, parse what it wrote.
 *
 * The scratch directory is this function's, and it goes whatever happens -- a caller that owns it
 * has to remember, and the one that forgot left a gigabyte of wav per meeting in /tmp.
 */
export async function transcribeAudio(file: string, opts: WhisperRun): Promise<Segment[]> {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "sb-whisper-"));
  const base = path.join(scratch, "transcript");
  try {
    let audio = file;
    if (!isWhisperReadyWav(file)) {
      if (!opts.ffmpeg) throw new Error("ffmpeg is not installed, and this audio needs converting; run the setup script");
      audio = path.join(scratch, "input.wav");
      try {
        await run(opts.ffmpeg, ["-y", "-i", file, "-ar", String(SAMPLE_RATE), "-ac", "1", "-c:a", "pcm_s16le", audio], {
          timeout: opts.ffmpegTimeoutMs ?? FFMPEG_TIMEOUT_MS,
        });
      } catch (err) {
        throw new Error(`That audio could not be read: ${ffmpegReason(err)}`);
      }
    }
    await run(opts.whisper, ["-m", opts.model, "-f", audio, "-l", "en", "-oj", "-of", base], {
      timeout: opts.whisperTimeoutMs ?? WHISPER_TIMEOUT_MS,
      maxBuffer: 32 * 1024 * 1024,
    });
    return parseWhisperJson(fs.readFileSync(`${base}.json`, "utf8"));
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/** Why ffmpeg gave up, in the one line that says it.
 *
 *  Everything it prints before that is a version banner and a build configuration, and the whole
 *  lot arrives on `err.message` with the command line in front of it. Unhandled, that is what an
 *  item's error field holds and what the debrief page puts on screen under the microphone. */
function ffmpegReason(err: unknown): string {
  const stderr = typeof (err as { stderr?: unknown })?.stderr === "string" ? (err as { stderr: string }).stderr : "";
  const last = stderr.split("\n").map((l) => l.trim()).filter(Boolean).pop();
  return last || (err instanceof Error ? err.message.split("\n")[0] : String(err));
}

/** The same pass, as one paragraph of plain text -- what a dictation wants and a transcript pane
 *  does not. */
export async function transcribeToText(file: string, opts: WhisperRun): Promise<string> {
  return segmentsToText(await transcribeAudio(file, opts));
}
