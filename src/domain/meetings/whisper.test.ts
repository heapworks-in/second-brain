import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { isWhisperReadyWav, transcribeAudio, transcribeToText } from "./whisper";
import { wavHeader } from "./live";

const here = path.dirname(fileURLToPath(import.meta.url));
const FAKE_WHISPER = path.join(here, "..", "..", "test", "fake-whisper.js");
const FAKE_FFMPEG = path.join(here, "..", "..", "test", "fake-ffmpeg.js");

let dir: string;
beforeEach(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), "sb-whisper-test-"))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function wav(name = "ready.wav"): string {
  const data = Buffer.alloc(16000 * 2);
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.concat([wavHeader(data.length), data]));
  return file;
}

/** What a browser hands over: Opus in a WebM wrapper, which whisper cannot read. */
function webm(): string {
  const file = path.join(dir, "dictation.webm");
  fs.writeFileSync(file, Buffer.from("not a wav at all"));
  return file;
}

describe("isWhisperReadyWav", () => {
  it("knows 16 kHz mono PCM when it sees it", () => {
    expect(isWhisperReadyWav(wav())).toBe(true);
  });

  it("says no to anything else, including a file that is not there", () => {
    expect(isWhisperReadyWav(webm())).toBe(false);
    expect(isWhisperReadyWav(path.join(dir, "missing.wav"))).toBe(false);
  });
});

describe("transcribeAudio", () => {
  it("runs whisper straight over audio that needs no converting", async () => {
    const segments = await transcribeAudio(wav(), { whisper: FAKE_WHISPER, model: "model.bin", ffmpeg: null });
    expect(segments.map((s) => s.text)).toEqual(["Hello world", "this is the meeting"]);
  });

  it("converts what whisper cannot read first", async () => {
    expect(await transcribeToText(webm(), { whisper: FAKE_WHISPER, model: "model.bin", ffmpeg: FAKE_FFMPEG })).toBe("Hello world this is the meeting");
  });

  /** Handing whisper a container it cannot read produces confident nonsense rather than an
   *  error, so the missing converter has to be the thing that stops. */
  it("refuses to guess when the audio needs converting and there is no ffmpeg", async () => {
    await expect(transcribeAudio(webm(), { whisper: FAKE_WHISPER, model: "model.bin", ffmpeg: null })).rejects.toThrow(/ffmpeg is not installed/);
  });

  /** Unhandled, ffmpeg's version banner and build configuration are what an item's error field
   *  holds and what the debrief page puts on screen under the microphone. */
  it("reports why ffmpeg gave up, not its version banner", async () => {
    process.env.SB_FAKE_FFMPEG_FAIL = "Invalid data found when processing input";
    try {
      await expect(transcribeAudio(webm(), { whisper: FAKE_WHISPER, model: "model.bin", ffmpeg: FAKE_FFMPEG })).rejects.toThrow(
        "That audio could not be read: Invalid data found when processing input",
      );
    } finally {
      delete process.env.SB_FAKE_FFMPEG_FAIL;
    }
  });

  it("takes its scratch directory with it, whichever way it ends", async () => {
    const before = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("sb-whisper-")).length;
    await expect(transcribeAudio(webm(), { whisper: FAKE_WHISPER, model: "model.bin", ffmpeg: null })).rejects.toThrow();
    await transcribeAudio(wav(), { whisper: FAKE_WHISPER, model: "model.bin", ffmpeg: null });
    expect(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("sb-whisper-")).length).toBe(before);
  });
});
