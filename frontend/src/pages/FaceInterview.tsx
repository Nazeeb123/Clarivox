import { useEffect, useRef, useState } from "react";
import { ApiError, errorMessage, get, post, upload } from "../api";
import { Heading } from "../components/Shell";

// Face checks run in the browser. The video never leaves this computer.
const VISION_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
const WASM_URL = `${VISION_URL}/wasm`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

type Question = { id: string; topic: string; text: string };
type Result = { id: number; answer: string; score: number; feedback: string; follow_up: string };
type Presence = { face: number; eye: number };

// Rough check: is the head turned toward the camera? (Head direction, not eye tracking.)
function lookingAtCamera(m?: ArrayLike<number>): boolean {
  if (!m || m.length < 16) return false;
  const yaw = Math.atan2(-m[8], Math.hypot(m[0], m[4])) * (180 / Math.PI);
  const pitch = Math.atan2(m[9], m[10]) * (180 / Math.PI);
  return Math.abs(yaw) < 20 && Math.abs(pitch) < 18;
}

const pct = (part: number, whole: number) => (whole ? Math.round((100 * part) / whole) : 0);

export default function FaceInterview() {
  const [topics, setTopics] = useState<string[]>([]);
  const [topic, setTopic] = useState("");
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [presence, setPresence] = useState<Presence | null>(null);
  const [live, setLive] = useState({ face: false, eye: false });
  const [cameraOn, setCameraOn] = useState(false);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState("");

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<any>(null);
  const statsRef = useRef({ frames: 0, face: 0, eye: 0 });
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const rafRef = useRef(0);
  const lastDetectRef = useRef(0);

  useEffect(() => {
    get<string[]>("/api/topics")
      .then((t) => {
        setTopics(t);
        setTopic(t[0] ?? "");
      })
      .catch((err) => setError(errorMessage(err)));
    return () => stopCamera();
  }, []);

  async function loadFaceModel() {
    if (landmarkerRef.current) return;
    const vision: any = await import(/* @vite-ignore */ VISION_URL);
    const fileset = await vision.FilesetResolver.forVisionTasks(WASM_URL);
    landmarkerRef.current = await vision.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL },
      runningMode: "VIDEO",
      numFaces: 1,
      outputFacialTransformationMatrixes: true,
    });
  }

  function loop() {
    const video = videoRef.current;
    const lm = landmarkerRef.current;
    if (!video || !lm || !streamRef.current) return;
    const now = performance.now();
    if (video.readyState >= 2 && now - lastDetectRef.current > 100) {
      lastDetectRef.current = now;
      const res = lm.detectForVideo(video, now);
      const hasFace = res.faceLandmarks.length > 0;
      const looking = hasFace && lookingAtCamera(res.facialTransformationMatrixes?.[0]?.data);
      const stats = statsRef.current;
      stats.frames += 1;
      if (hasFace) stats.face += 1;
      if (looking) stats.eye += 1;
      if (stats.frames % 5 === 0) setLive({ face: hasFace, eye: looking });
    }
    rafRef.current = requestAnimationFrame(loop);
  }

  async function startCamera() {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480 },
        audio: true,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraOn(true);
      await loadFaceModel();
      loop();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open the camera.");
    }
  }

  function stopCamera() {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraOn(false);
  }

  async function startInterview() {
    setError("");
    setFinished(false);
    try {
      const s = await post<{ id: number }>("/api/sessions", { topic });
      setSessionId(s.id);
      await nextQuestion(s.id);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function nextQuestion(id: number) {
    setResult(null);
    setPresence(null);
    try {
      setQuestion(await get<Question>(`/api/sessions/${id}/next-question`));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setFinished(true);
        setQuestion(null);
      } else {
        setError(errorMessage(err));
      }
    }
  }

  function startRecording() {
    const stream = streamRef.current;
    if (!stream || sessionId === null || question === null) return;
    statsRef.current = { frames: 0, face: 0, eye: 0 };
    const recorder = new MediaRecorder(new MediaStream(stream.getAudioTracks()));
    chunksRef.current = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunksRef.current.push(e.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
      submit(blob);
    };
    recorder.start();
    recorderRef.current = recorder;
    setRecording(true);
  }

  function stopRecording() {
    const s = statsRef.current;
    setPresence({ face: pct(s.face, s.frames), eye: pct(s.eye, s.frames) });
    setRecording(false);
    recorderRef.current?.stop();
  }

  async function submit(blob: Blob) {
    if (sessionId === null || question === null) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("question_id", question.id);
      form.append("audio", blob, "answer.webm");
      setResult(await upload<Result>(`/api/sessions/${sessionId}/voice-answer`, form));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <Heading label="Face interview" title="Practise on camera" />
      {error && <div className="error">{error}</div>}

      <div className="bento">
        <section className="card span-2" style={{ gap: 12 }}>
          <div
            style={{
              position: "relative",
              borderRadius: 18,
              overflow: "hidden",
              background: "#000",
              aspectRatio: "4 / 3",
              maxWidth: "100%",
            }}
          >
            <video
              ref={videoRef}
              muted
              playsInline
              style={{ width: "100%", height: "100%", objectFit: "cover", transform: "scaleX(-1)" }}
            />
            {!cameraOn && (
              <div className="muted" style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
                Camera is off
              </div>
            )}
          </div>

          <div className="row wrap">
            {!cameraOn ? (
              <button className="btn btn-primary" onClick={startCamera}>Turn on camera</button>
            ) : (
              <button className="btn" onClick={stopCamera}>Turn off camera</button>
            )}
            <select
              className="select"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              disabled={sessionId !== null && !finished}
            >
              {topics.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
            {(!question || finished) && (
              <button className="btn btn-primary" onClick={startInterview} disabled={!cameraOn || !topic}>
                Start interview
              </button>
            )}
          </div>

          {cameraOn && (
            <div className="muted" style={{ fontSize: 13 }}>
              Face: {live.face ? "in frame" : "not found"} · Looking at the camera: {live.eye ? "yes" : "no"}
            </div>
          )}
        </section>

        <section className="card" style={{ gap: 12 }}>
          <div className="label">Question</div>
          {finished && <div className="notice">You finished this set. Start again to practise more.</div>}
          {question ? (
            <>
              <div className="h" style={{ fontSize: 18 }}>{question.text}</div>
              <div className="row wrap">
                {!recording ? (
                  <button className="btn btn-primary" onClick={startRecording} disabled={busy || !cameraOn}>
                    Start answer
                  </button>
                ) : (
                  <button className="btn btn-danger" onClick={stopRecording}>Stop and submit</button>
                )}
                {busy && <span className="muted">Scoring your answer...</span>}
              </div>
            </>
          ) : (
            !finished && <div className="muted">Start the interview to see your first question.</div>
          )}
        </section>

        <section className="card" style={{ gap: 12 }}>
          <div className="label">Your feedback</div>
          {presence && (
            <div className="bento" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <div>
                <div className="label">Face in frame</div>
                <div className="big-num" style={{ fontSize: 30 }}>{presence.face}%</div>
              </div>
              <div>
                <div className="label">Looking at camera</div>
                <div className="big-num" style={{ fontSize: 30 }}>{presence.eye}%</div>
              </div>
            </div>
          )}
          {result ? (
            <>
              <div className="h" style={{ fontSize: 28 }}>{result.score}/10</div>
              <div style={{ whiteSpace: "pre-wrap", fontSize: 14, lineHeight: 1.6 }}>{result.feedback}</div>
              {presence && presence.eye < 60 && (
                <div className="notice">You looked away from the camera often. Look at the lens when you speak.</div>
              )}
              <div className="muted" style={{ fontSize: 13 }}>Your answer: {result.answer}</div>
              {result.follow_up && (
                <div className="muted" style={{ fontSize: 13 }}>Follow-up: {result.follow_up}</div>
              )}
              <button className="btn btn-primary" onClick={() => sessionId !== null && nextQuestion(sessionId)}>
                Next question
              </button>
            </>
          ) : (
            <div className="muted">Your score, tips and camera summary appear here after you stop an answer.</div>
          )}
        </section>
      </div>
    </div>
  );
}