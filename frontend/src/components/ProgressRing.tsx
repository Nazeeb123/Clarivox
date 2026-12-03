import type { ReactNode } from "react";

type Diff = { solved: number; total: number };

export type RingBucket = {
  attempted: number;
  correct: number;
  wrong: number;
  total: number;
  by_difficulty?: Record<string, Diff>;
  by_section?: Record<string, {
    label: string;
    solved: number;
    total: number;
    attempted?: number;
    accuracy?: number | null;
    weak?: boolean;
  }>;
};

const DIFFS = [
  { key: "Easy", label: "Easy", color: "var(--good-ring)" },
  { key: "Medium", label: "Med.", color: "var(--warn-ring)" },
  { key: "Hard", label: "Hard", color: "var(--bad-strong)" },
] as const;

const SIZE = 170;
const STROKE = 10;
const RADIUS = (SIZE - STROKE) / 2;
const CIRC = 2 * Math.PI * RADIUS;

/**
 * LeetCode-style progress ring: solved out of total, how many are being attempted,
 * and solved / total for each difficulty when the bank has difficulty levels.
 */
export default function ProgressRing({
  bucket,
  title,
  footer,
  className,
}: {
  bucket: RingBucket;
  title: string;
  footer?: ReactNode;
  className?: string;
}) {
  const total = Math.max(bucket.total, 1);
  const diffs = bucket.by_difficulty ?? {};
  const hasDifficulty = DIFFS.some((d) => (diffs[d.key]?.total ?? 0) > 0);

  // Each difficulty's solved slice, drawn one after another around the ring.
  let offset = 0;
  // Without difficulty levels (OA, fundamentals) draw one arc for everything solved.
  const slices = !hasDifficulty
    ? [{ color: "var(--good)", length: (bucket.correct / total) * CIRC, offset: 0 }]
    : DIFFS.map((d) => {
    const solved = diffs[d.key]?.solved ?? 0;
    const length = (solved / total) * CIRC;
    const slice = { color: d.color, length, offset };
    offset += length;
    return slice;
  });

  const remaining = Math.max(bucket.total - bucket.attempted, 0);

  return (
    <section className={`card ${className ?? ""}`} style={{ gap: 12 }}>
      <div className="label">{title}</div>
      <div className="row wrap" style={{ gap: 24, alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ position: "relative", width: SIZE, height: SIZE, flexShrink: 0 }}>
          <svg width={SIZE} height={SIZE} style={{ transform: "rotate(-90deg)" }}>
            <circle
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={RADIUS}
              fill="none"
              stroke="var(--track)"
              strokeWidth={STROKE}
            />
            {slices.map((s, i) =>
              s.length > 0 ? (
                <circle
                  key={i}
                  cx={SIZE / 2}
                  cy={SIZE / 2}
                  r={RADIUS}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={STROKE}
                  strokeLinecap="round"
                  strokeDasharray={`${s.length} ${CIRC}`}
                  strokeDashoffset={-s.offset}
                />
              ) : null,
            )}
          </svg>
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 2,
            }}
          >
            <div>
              <span className="h" style={{ fontSize: 38 }}>{bucket.correct}</span>
              <span className="muted" style={{ fontSize: 16 }}>/{bucket.total}</span>
            </div>
            <div style={{ color: "var(--good)", fontSize: 14 }}>✓ Solved</div>
            <div className="muted" style={{ fontSize: 13 }}>{bucket.wrong} to revisit</div>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1, minWidth: 140 }}>
          {bucket.by_section ? (
            Object.values(bucket.by_section).map((s) => (
              <div
                key={s.label}
                className="row row-between"
                style={{ background: "var(--surface-2)", borderRadius: 10, padding: "10px 14px" }}
              >
                <span>
                  {s.label}
                  {s.attempted !== undefined && (
                    <small className="muted" style={{ display: "block", fontSize: 10 }}>
                      {s.accuracy === null || s.accuracy === undefined
                        ? "Not attempted"
                        : `${s.accuracy}% accuracy · ${s.attempted} attempted`}
                    </small>
                  )}
                </span>
                <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
                  {s.weak && <small style={{ color: "var(--bad)", fontSize: 9 }}>Focus</small>}
                  {s.solved}/{s.total}
                </span>
              </div>
            ))
          ) : hasDifficulty ? (
            DIFFS.map((d) => {
              const v = diffs[d.key] ?? { solved: 0, total: 0 };
              return (
                <div
                  key={d.key}
                  className="row row-between"
                  style={{
                    background: "var(--surface-2)",
                    borderRadius: 10,
                    padding: "10px 14px",
                  }}
                >
                  <span style={{ color: d.color, fontWeight: 600 }}>{d.label}</span>
                  <span>{v.solved}/{v.total}</span>
                </div>
              );
            })
          ) : (
            <>
              {[
                { label: "Correct", value: bucket.correct, color: "var(--good)" },
                { label: "Wrong", value: bucket.wrong, color: "var(--bad)" },
                { label: "Not yet tried", value: remaining, color: "var(--fg-soft)" },
              ].map((row) => (
                <div
                  key={row.label}
                  className="row row-between"
                  style={{
                    background: "var(--surface-2)",
                    borderRadius: 10,
                    padding: "10px 14px",
                  }}
                >
                  <span style={{ color: row.color, fontWeight: 600 }}>{row.label}</span>
                  <span>{row.value}</span>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
      {footer && <div className="progress-ring-footer">{footer}</div>}
    </section>
  );
}