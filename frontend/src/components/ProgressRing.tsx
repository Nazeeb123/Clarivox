import type { ReactNode } from "react";

type Diff = { solved: number; total: number };

export type RingBucket = {
  attempted: number;
  correct: number;
  wrong: number;
  total: number;
  by_difficulty?: Record<string, Diff>;
  by_section?: Record<string, { label: string; solved: number; total: number }>;
};

const DIFFS = [
  { key: "Easy", label: "Easy", color: "#2dd4bf" },
  { key: "Medium", label: "Medium", color: "#fbbf24" },
  { key: "Hard", label: "Hard", color: "#f87171" },
] as const;

const PALETTE = ["#2dd4bf", "#38bdf8", "#a78bfa", "#fbbf24", "#f87171"];

const SIZE = 180;
const STROKE = 14;
const GAP = 5; // px of empty space between arcs, so they read as separate segments
const RADIUS = (SIZE - STROKE) / 2;
const CIRC = 2 * Math.PI * RADIUS;

type Segment = { label: string; color: string; value: number; of: number };

/**
 * Progress ring in the style of the security dashboard: thick glowing arcs on a dark track,
 * with a legend below each value shown as a thin bar.
 */
export default function ProgressRing({
  bucket,
  title,
  className,
  footer,
}: {
  bucket: RingBucket;
  title: string;
  className?: string;
  footer?: ReactNode;
}) {
  const total = Math.max(bucket.total, 1);
  const diffs = bucket.by_difficulty ?? {};
  const hasDifficulty = DIFFS.some((d) => (diffs[d.key]?.total ?? 0) > 0);

  const segments: Segment[] = bucket.by_section
    ? Object.values(bucket.by_section).map((s, i) => ({
      label: s.label,
      color: PALETTE[i % PALETTE.length],
      value: s.solved,
      of: s.total,
    }))
    : hasDifficulty
      ? DIFFS.map((d) => ({
        label: d.label,
        color: d.color,
        value: diffs[d.key]?.solved ?? 0,
        of: diffs[d.key]?.total ?? 0,
      }))
      : [
        { label: "Solved", color: "#2dd4bf", value: bucket.correct, of: bucket.total },
        { label: "Wrong", color: "#f87171", value: bucket.wrong, of: bucket.total },
      ];

  // Lay the arcs end to end around the ring, leaving a small gap after each one.
  let cursor = 0;
  const arcs = segments
    .map((s) => {
      const share = (s.value / total) * CIRC;
      const arc = { ...s, length: Math.max(0, share - (s.value > 0 ? GAP : 0)), offset: cursor };
      cursor += share;
      return arc;
    })
    .filter((arc) => arc.length > 0);

  const remaining = Math.max(bucket.total - bucket.attempted, 0);

  return (
    <section className={`card ${className ?? ""}`} style={{ gap: 16 }}>
      <div className="label">{title}</div>

      <div className="row wrap" style={{ gap: 28, alignItems: "center", justifyContent: "space-between" }}>
        <div
          style={{
            position: "relative",
            width: SIZE,
            height: SIZE,
            flexShrink: 0,
            borderRadius: "50%",
            background: "radial-gradient(circle, rgba(45,212,191,0.14) 0%, transparent 65%)",
          }}
        >
          <svg width={SIZE} height={SIZE} style={{ transform: "rotate(-90deg)", overflow: "visible" }}>
            <circle
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={RADIUS}
              fill="none"
              stroke="rgba(255,255,255,0.07)"
              strokeWidth={STROKE}
            />
            {arcs.map((arc) => (
              <circle
                key={arc.label}
                cx={SIZE / 2}
                cy={SIZE / 2}
                r={RADIUS}
                fill="none"
                stroke={arc.color}
                strokeWidth={STROKE}
                strokeLinecap="round"
                strokeDasharray={`${arc.length} ${CIRC}`}
                strokeDashoffset={-arc.offset}
                style={{ filter: `drop-shadow(0 0 6px ${arc.color})` }}
              />
            ))}
          </svg>

          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <div className="h" style={{ fontSize: 34, lineHeight: 1 }}>
              {bucket.correct}
              <span className="muted" style={{ fontSize: 15 }}>/{bucket.total}</span>
            </div>
            <div style={{ color: "#5eead4", fontSize: 12, marginTop: 6, letterSpacing: 0.4 }}>Solved</div>
            <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
              {bucket.wrong} to revisit · {remaining} not tried
            </div>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14, flex: 1, minWidth: 160 }}>
          {segments.map((s) => {
            const pct = s.of ? Math.min(100, Math.round((s.value / s.of) * 100)) : 0;
            return (
              <div key={s.label}>
                <div className="row row-between" style={{ fontSize: 13, alignItems: "center" }}>
                  <span className="row" style={{ gap: 8, alignItems: "center" }}>
                    <i
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 99,
                        background: s.color,
                        boxShadow: `0 0 8px ${s.color}`,
                        display: "inline-block",
                      }}
                    />
                    {s.label}
                  </span>
                  <strong>{s.value}/{s.of}</strong>
                </div>
                <div
                  style={{
                    height: 6,
                    borderRadius: 99,
                    background: "rgba(255,255,255,0.07)",
                    marginTop: 7,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${pct}%`,
                      height: "100%",
                      borderRadius: 99,
                      background: `linear-gradient(90deg, ${s.color}, ${s.color}aa)`,
                      boxShadow: `0 0 10px ${s.color}88`,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {footer && (
        <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 12 }}>{footer}</div>
      )}
    </section>
  );
}