import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { checkTools } from "@/domain/meetings/tools";
import { transcribeToText } from "@/domain/meetings/whisper";
import { crossSite, errorResponse, forbidden } from "@/lib/api";

export const dynamic = "force-dynamic";

/** Ninety seconds of Opus is well under a megabyte; ten minutes of it is a few. Past this it is
 *  not a debrief any more, and whisper would hold the request open for minutes. */
const MAX_BYTES = 40 * 1024 * 1024;

/** A dictation is somebody waiting at the microphone, not an hour of meeting. */
const WHISPER_TIMEOUT_MS = 5 * 60 * 1000;
const FFMPEG_TIMEOUT_MS = 60 * 1000;

/** What the browser hands us, as a file extension. ffmpeg probes the content rather than trusting
 *  the name, so this only has to be plausible. */
function extensionFor(mime: string): string {
  if (mime.includes("webm")) return ".webm";
  if (mime.includes("ogg")) return ".ogg";
  if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac")) return ".m4a";
  if (mime.includes("wav")) return ".wav";
  return ".bin";
}

/**
 * Speech in, text out. Nothing is kept.
 *
 * The debrief wants to be spoken: it is the last thing at the end of a day, and ninety seconds of
 * talking is a thing somebody will actually do where three minutes of typing is a thing they will
 * mean to do. The audio exists for as long as whisper takes to read it and is then gone -- it is
 * not a recording of anything, it is a keyboard.
 *
 * The same whisper and the same models the meeting recorder already installed, so this costs
 * nothing new on the machine, and like everything else here it never leaves it.
 */
export async function POST(req: Request): Promise<Response> {
  try {
    if (crossSite(req)) return forbidden();
    const bytes = Buffer.from(await req.arrayBuffer());
    if (bytes.length === 0) return NextResponse.json({ error: "No audio arrived" }, { status: 400 });
    if (bytes.length > MAX_BYTES) return NextResponse.json({ error: "That is too long to read in one go" }, { status: 413 });

    const tools = checkTools(getDb());
    if (!tools.whisper) return NextResponse.json({ error: "whisper-cli is not installed, so there is nothing to listen with" }, { status: 503 });
    // Either model will do. The bigger one is the one that gets a name right, which on a debrief
    // full of names is the whole job, so it is preferred when it is there.
    const model = tools.finalModel ?? tools.baseModel;
    if (!model) return NextResponse.json({ error: "No whisper model is installed; run the setup script" }, { status: 503 });
    if (!tools.ffmpeg) return NextResponse.json({ error: "ffmpeg is not installed, and browser audio needs converting" }, { status: 503 });

    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "sb-dictate-"));
    const file = path.join(scratch, `dictation${extensionFor(req.headers.get("content-type") ?? "")}`);
    try {
      fs.writeFileSync(file, bytes);
      const text = await transcribeToText(file, {
        whisper: tools.whisper,
        model,
        ffmpeg: tools.ffmpeg,
        whisperTimeoutMs: WHISPER_TIMEOUT_MS,
        ffmpegTimeoutMs: FFMPEG_TIMEOUT_MS,
      });
      return NextResponse.json({ text });
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  } catch (err) {
    return errorResponse(err);
  }
}
