"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * The microphone, for the one surface that should never have been a textarea.
 *
 * A debrief is the last thing at the end of a day. Ninety seconds of talking is a thing somebody
 * will actually do; three minutes of typing is a thing they will mean to do tomorrow. The audio
 * goes to this machine's own whisper and is deleted the moment it has been read -- the same
 * binary and the same model the meeting recorder already installed, so it costs nothing new and,
 * like everything else here, never leaves the machine.
 */

export type DictationState = "idle" | "recording" | "reading";

/** Below this there is no audio in the file, only a container header -- a button pressed twice by
 *  accident, or a microphone that never opened. Sending it spends a subprocess to be told by
 *  ffmpeg what the byte count already said. */
const MIN_BYTES = 2048;

export interface Dictation {
  state: DictationState;
  /** How long the microphone has been open, in seconds. */
  seconds: number;
  error: string | null;
  /** False where the browser has no MediaRecorder, which is the only unrecoverable case. */
  supported: boolean;
  start: () => void;
  stop: () => void;
}

export function useDictation(onText: (text: string) => void): Dictation {
  const [state, setState] = useState<DictationState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  // The callback is read at stop time, not captured at start: it closes over the account text,
  // which the person may well have carried on editing while the microphone was open.
  const sink = useRef(onText);
  useEffect(() => {
    sink.current = onText;
  }, [onText]);

  const supported = typeof window !== "undefined" && typeof window.MediaRecorder !== "undefined";

  useEffect(() => {
    if (state !== "recording") return;
    const tick = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(tick);
  }, [state]);

  // A tab closed or navigated away from mid-sentence must not leave the microphone light on.
  useEffect(() => () => recorder.current?.stream.getTracks().forEach((t) => t.stop()), []);

  const start = useCallback(() => {
    if (!supported) {
      setError("This browser cannot record");
      return;
    }
    setError(null);
    void (async () => {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        // Overwhelmingly a refused permission prompt, and the browser's own dialog has already
        // said the rest.
        setError("No microphone — allow access for this page and try again");
        return;
      }
      const chunks: Blob[] = [];
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        if (blob.size < MIN_BYTES) {
          setState("idle");
          setError("Nothing was recorded");
          return;
        }
        setState("reading");
        void (async () => {
          try {
            const res = await fetch("/api/debrief/dictate", {
              method: "POST",
              headers: { "content-type": blob.type },
              body: blob,
            });
            const body = (await res.json()) as { text?: string; error?: string };
            if (!res.ok || !body.text) {
              setError(body.error ?? "That could not be read");
              return;
            }
            sink.current(body.text);
          } catch {
            setError("That could not be read");
          } finally {
            setState("idle");
          }
        })();
      };
      recorder.current = rec;
      setSeconds(0);
      setState("recording");
      rec.start();
    })();
  }, [supported]);

  const stop = useCallback(() => {
    recorder.current?.stop();
    recorder.current = null;
  }, []);

  return { state, seconds, error, supported, start, stop };
}

/** m:ss, so a long debrief reads as a length rather than as a count of seconds. */
export function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
