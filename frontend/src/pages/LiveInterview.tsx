import { useEffect, useRef, useState } from "react";
import { API_URL, getToken } from "../api";
import type { Turn } from "../components/Feedback";
import { useEyeContact } from "../components/EyeContact";
import { getCachedPreferences, loadPreferences, type Preferences } from "../preferences";

type Status = "idle" | "connecting" | "live" | "ended" | "error";

const LABELS: Record<Status, string> = {
  idle: "",
  connecting: "Connecting...",
  live: "Live. Speak when the interviewer finishes a question.",
  ended: "Interview ended.",
  error: "",
};

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(data: string): Int16Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Int16Array(bytes.buffer);
}

// Turns microphone samples (Float32, at the device's rate) into 16 kHz 16-bit PCM for Gemini.
function toPcm16k(input: Float32Array, inputRate: number): Int16Array {
  const ratio = inputRate / 16000;
  const length = Math.floor(input.length / ratio);
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const sample = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)]));
    out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return out;
}

function formatTime(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function LiveSession({
  mode,
  topics,
  useResume,
  onFinish,
}: {
  mode: "voice" | "face";
  topics: string[];
  useResume: boolean;
  onFinish: (turns: Turn[]) => void;
}) {
  const face = mode === "face";
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState("");
  const [lines, setLines] = useState<Turn[]>([]);
  const [prefs, setPrefs] = useState<Preferences>(() => getCachedPreferences() ?? ({} as Preferences));
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const linesRef = useRef<Turn[]>([]);
  const finishedRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const readyRef = useRef(false);
  const micRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const playCtxRef = useRef<AudioContext | null>(null);
  const nextTimeRef = useRef(0);
  const eye = useEyeContact(videoRef, face && status === "live");

  // Interview settings: the timer ends the interview when it runs out, and captions or subtitles control the transcript.
  const timerOn = prefs.interview_timer_enabled !== false;
  const durationSeconds = Number(prefs.interview_duration_minutes ?? 30) * 60;
  const showTranscript = prefs.speech_to_text_captions !== false && prefs.subtitles_enabled !== false;
  const remaining = timerOn && startedAt !== null && status === "live"
    ? Math.max(0, durationSeconds - Math.floor((now - startedAt) / 1000))
    : null;
  useEffect(() => {
    if (!timerOn || status !== "live") return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [timerOn, status]);
  useEffect(() => {
    if (remaining === 0) finish();
  }, [remaining]);

  function stop(final: Status) {
    readyRef.current = false;
    wsRef.current?.close();
    wsRef.current = null;
    micRef.current?.getTracks().forEach((t) => t.stop());
    micRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    micCtxRef.current?.close();
    micCtxRef.current = null;
    playCtxRef.current?.close();
    playCtxRef.current = null;
    nextTimeRef.current = 0;
    setStatus(final);
  }

  // Stops everything and hands the conversation to the feedback screen. Runs once per interview.
  function finish() {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const turns = linesRef.current;
    stop("ended");
    onFinish(turns);
  }

  // Stop the microphone and the connection when the user leaves the page.
  useEffect(() => () => stop("idle"), []);

  function addLine(role: Turn["role"], text: string) {
    const current = linesRef.current;
    const last = current[current.length - 1];
    const next: Turn[] =
      last && last.role === role
        ? [...current.slice(0, -1), { role, content: last.content + text }]
        : [...current, { role, content: text }];
    linesRef.current = next;
    setLines(next);
  }

  function play(pcm: Int16Array) {
    const ctx = playCtxRef.current;
    if (!ctx) return;
    // Gemini sends 24 kHz audio. The browser resamples it when the buffer is created at that rate.
    const buffer = ctx.createBuffer(1, pcm.length, 24000);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 0x8000;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime, nextTimeRef.current);
    source.start(startAt);
    nextTimeRef.current = startAt + buffer.duration;
  }

  async function start() {
    setMessage("");
    setStatus("connecting");
    finishedRef.current = false;
    linesRef.current = [];
    setLines([]);
    const saved = await loadPreferences().catch(() => getCachedPreferences() ?? ({} as Preferences));
    setPrefs(saved);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: face ? { facingMode: "user" } : false,
      });
      micRef.current = stream;
      if (face && videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
      }

      const micCtx = new AudioContext();
      micCtxRef.current = micCtx;
      const source = micCtx.createMediaStreamSource(stream);
      const processor = micCtx.createScriptProcessor(4096, 1, 1);
      // A silent gain node keeps the processor running without playing the microphone back.
      const silent = micCtx.createGain();
      silent.gain.value = 0;
      source.connect(processor);
      processor.connect(silent);
      silent.connect(micCtx.destination);

      playCtxRef.current = new AudioContext();
      nextTimeRef.current = 0;

      const ws = new WebSocket(API_URL.replace(/^http/, "ws") + "/api/live/ws");
      wsRef.current = ws;
      // The login token and interview scope go in the first message, so they never appear in a URL or a log.
      ws.onopen = () => ws.send(JSON.stringify({ token: getToken() ?? "", topics, use_resume: useResume, preferences: saved }));

      processor.onaudioprocess = (event) => {
        if (!readyRef.current || ws.readyState !== WebSocket.OPEN) return;
        const pcm = toPcm16k(event.inputBuffer.getChannelData(0), micCtx.sampleRate);
        ws.send(JSON.stringify({ audio: toBase64(new Uint8Array(pcm.buffer)) }));
      };

      ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.ready) {
          readyRef.current = true;
          setStartedAt(Date.now());
          setStatus("live");
        } else if (msg.audio) {
          play(fromBase64(msg.audio));
        } else if (msg.transcript) {
          addLine(msg.transcript.role, msg.transcript.text);
        } else if (msg.error) {
          setMessage(msg.error);
          stop("error");
        } else if (msg.ended) {
          finish();
        }
      };
      ws.onerror = () => {
        setMessage("Could not reach the interview. Check that the backend is running.");
      };
      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        if (readyRef.current) {
          finish();
        } else {
          setMessage("Could not start the interview. Make sure you are logged in and the Gemini key is set.");
          stop("error");
        }
      };
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Microphone or camera access was blocked.");
      stop("error");
    }
  }

  const running = status === "connecting" || status === "live";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 720 }}>
      {face && (
        <div
          style={{
            width: "100%",
            maxWidth: 480,
            aspectRatio: "4 / 3",
            background: "#000",
            borderRadius: 12,
            overflow: "hidden",
          }}
        >
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            style={{ width: "100%", height: "100%", objectFit: "cover", transform: "scaleX(-1)" }}
          />
        </div>
      )}
      {face && running && eye.noFace && (
        <div className="notice">Your face isn't visible. Sit in front of the camera.</div>
      )}
      {face && eye.unavailable && (
        <div className="muted" style={{ fontSize: 13 }}>
          The eye-contact check isn't available in this browser. The interview still works.
        </div>
      )}
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        {running ? (
          <button className="btn" onClick={finish}>End interview</button>
        ) : (
          <button className="btn btn-primary" onClick={start}>
            Start {face ? "face" : "voice"} interview
          </button>
        )}
        {remaining !== null && (
          <span className="chip" style={{ cursor: "default" }}>
            {remaining === 0 ? "Time's up" : formatTime(remaining)}
          </span>
        )}
        <span className="muted" style={{ fontSize: 13 }}>{LABELS[status]}</span>
      </div>
      {message && <div className="error">{message}</div>}
      {lines.length > 0 && showTranscript && (
        <div className="card" style={{ maxHeight: "70vh", height: 640, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
          {lines.map((l, i) => (
            <div key={i} style={{ fontSize: 14, lineHeight: 1.5 }}>
              <span className="muted" style={{ fontSize: 12 }}>{l.role === "user" ? "You" : "Interviewer"}: </span>
              {l.content}
            </div>
          ))}
        </div>
      )}
      {face && running && eye.away && (
        <div
          role="alert"
          style={{
            position: "fixed",
            top: 24,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 50,
            background: "#7f1d1d",
            color: "#fff",
            padding: "12px 18px",
            borderRadius: 12,
            boxShadow: "0 8px 30px rgba(0,0,0,0.4)",
            fontWeight: 600,
          }}
        >
          Look at the camera
        </div>
      )}
    </div>
  );
}