import { useEffect, useState } from "react";
import { get } from "../api";
import { todayString } from "./Shell";

// These types match what GET /api/practice/summary returns (practice.py, summary()).
export type PracticeBucket = {
  attempted: number;
  submissions: number;
  correct: number;
  wrong: number;
  total: number;
  by_difficulty: Record<string, { solved: number; total: number }>;
};

export type OaTopicStats = {
  topic: string;
  attempted: number;
  submissions: number;
  correct: number;
  wrong: number;
  accuracy: number | null;
};

export type FundamentalsSection = {
  label: string;
  solved: number;
  total: number;
  attempted: number;
  correct: number;
  wrong: number;
  accuracy: number | null;
  weak: boolean;
  last_practiced_at: string | null;
};

export type PracticeSummaryData = {
  code: PracticeBucket;
  oa: PracticeBucket & { by_topic: OaTopicStats[] };
  fundamentals: PracticeBucket & { by_section: Record<string, FundamentalsSection> };
  weekly_code_activity: { day: string; attempts: number }[];
  recent_code: {
    item_id: string;
    title: string;
    topic: string | null;
    difficulty: string;
    solved: boolean;
    attempts: number;
    last_attempted_at: string;
  }[];
  recent_fundamentals: {
    item_id: string;
    topic: string;
    section: string;
    solved: boolean;
    last_practiced_at: string;
  }[];
  solved_code: { item_id: string; title: string; difficulty: string; solved_at: string | null }[];
  wrong_items: { kind: "code" | "oa"; item_id: string; title: string; difficulty: string }[];
};

/**
 * Loads the practice summary for the user's local day and timezone, so the streak,
 * weekly bars and recent activity use the same dates.
 * Pages call this again after an attempt by changing `refreshKey`.
 */
export function usePracticeSummary(
  refreshKey = 0,
  onError?: (error: unknown) => void,
  onDone?: () => void,
) {
  const [data, setData] = useState<PracticeSummaryData | null>(null);
  useEffect(() => {
    const params = new URLSearchParams({
      today: todayString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    }).toString();
    get<PracticeSummaryData>(`/api/practice/summary?${params}`)
      .then(setData)
      .catch((error) => {
        setData(null);
        onError?.(error);
      })
      .finally(() => onDone?.());
  }, [refreshKey]);
  return data;
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="h" style={{ fontSize: 30 }}>{value}</div>
      <div className="muted">{label}</div>
    </div>
  );
}

function BucketRow({ title, bucket }: { title: string; bucket: PracticeBucket }) {
  return (
    <div style={{ marginBottom: 12 }}>
      <div className="label">{title}</div>
      <div className="row" style={{ gap: 28, flexWrap: "wrap" }}>
        <Stat label="Attempted" value={bucket.attempted} />
        <Stat label="Correct" value={bucket.correct} />
        <Stat label="Wrong" value={bucket.wrong} />
      </div>
    </div>
  );
}

/**
 * Attempted / correct / wrong counts for coding and OA.
 * Set `showSolved` on the Dashboard to list the coding problems the user has solved.
 */
export default function PracticeSummary({
  data,
  showSolved = false,
}: {
  data: PracticeSummaryData | null;
  showSolved?: boolean;
}) {
  if (!data) return null;
  return (
    <div className="card">
      <div className="label">Your practice</div>
      <BucketRow title="Coding" bucket={data.code} />
      <BucketRow title="Aptitude and reasoning (OA)" bucket={data.oa} />
      {showSolved && (
        <div>
          <div className="label">Solved coding problems</div>
          {data.solved_code.length === 0 && <div className="muted">None yet. Solve one in Coding.</div>}
          {data.solved_code.map((p) => (
            <div key={p.item_id} className="row row-between" style={{ padding: "6px 0" }}>
              <span>{p.title}</span>
              <span className="chip">{p.difficulty || "Solved"}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}