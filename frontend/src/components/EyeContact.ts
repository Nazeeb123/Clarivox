import { useEffect, useState, type RefObject } from "react";
import { FaceLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";

// Google's MediaPipe face model, run in the browser. Nothing from the camera leaves the device.
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.0/wasm";

// Head turned more than this many degrees counts as not looking at the camera.
const AWAY_DEGREES = 25;
// Looking away for this long (ms) shows the alert. Short glances don't trigger it.
const AWAY_AFTER_MS = 3000;

// Approximate head direction from the face's rotation matrix (column-major 4x4).
// Thresholds are rough. Tune AWAY_DEGREES if it flags you too easily.
function headAngles(m: ArrayLike<number>) {
  const yaw = (Math.atan2(m[8], m[10]) * 180) / Math.PI;
  const pitch = (Math.asin(Math.max(-1, Math.min(1, -m[9]))) * 180) / Math.PI;
  return { yaw, pitch };
}

export function useEyeContact(video: RefObject<HTMLVideoElement>, active: boolean) {
  const [away, setAway] = useState(false);
  const [noFace, setNoFace] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let frame = 0;
    let awaySince = 0;
    let landmarker: FaceLandmarker | null = null;

    (async () => {
      try {
        const vision = await FilesetResolver.forVisionTasks(WASM_URL);
        landmarker = await FaceLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
          runningMode: "VIDEO",
          numFaces: 1,
          outputFacialTransformationMatrixes: true,
        });
      } catch {
        if (!stopped) setUnavailable(true);
        return;
      }
      if (stopped) {
        landmarker.close();
        return;
      }

      const tick = () => {
        if (stopped || !landmarker) return;
        const el = video.current;
        if (el && el.readyState >= 2) {
          const now = performance.now();
          const result = landmarker.detectForVideo(el, now);
          const face = result.faceLandmarks?.[0];
          const matrix = result.facialTransformationMatrixes?.[0]?.data;
          if (!face || !matrix) {
            setNoFace(true);
            setAway(false);
            awaySince = 0;
          } else {
            setNoFace(false);
            const { yaw, pitch } = headAngles(matrix);
            const turned = Math.abs(yaw) > AWAY_DEGREES || Math.abs(pitch) > AWAY_DEGREES;
            if (turned) {
              if (!awaySince) awaySince = now;
              setAway(now - awaySince > AWAY_AFTER_MS);
            } else {
              awaySince = 0;
              setAway(false);
            }
          }
        }
        frame = requestAnimationFrame(tick);
      };
      tick();
    })();

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      landmarker?.close();
      setAway(false);
      setNoFace(false);
    };
    // The video element is stable; only start and stop matter here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return { away, noFace, unavailable };
}