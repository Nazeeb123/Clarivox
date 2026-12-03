import type { ReactNode } from "react";

export function Logo({ size = 30 }: { size?: number }) {
  return (
    <img
      src="/clarivox-logo.png"
      alt="Clarivox logo"
      width={size}
      height={size}
      style={{ borderRadius: size * 0.28, display: "block", flex: "none", objectFit: "cover" }}
    />
  );
}
export function Brand({ size = 34 }: { size?: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <img
        src="/clarivox-logo.png"
        alt="Clarivox logo"
        width={size}
        height={size}
        style={{ borderRadius: size * 0.28, display: "block", flex: "none", objectFit: "cover" }}
      />
      <div style={{ lineHeight: 1.15 }}>
        <div className="h" style={{ fontSize: 16, letterSpacing: "-0.01em" }}>Clarivox</div>
        <div style={{ fontSize: 11, color: "var(--muted)", letterSpacing: "0.04em" }}>AI Interview Coach</div>
      </div>
    </div>
  );
}

export function Wordmark({ size = 16 }: { size?: number }) {
  return (
    <span className="h" style={{ fontSize: size, letterSpacing: "-0.01em" }}>
      Clarivox
    </span>
  );
}

export function Backdrop() {
  return (
    <div className="backdrop" aria-hidden="true">
      <svg className="network-bg" viewBox="0 0 1600 900" preserveAspectRatio="none">
        <g className="network-lines">
          <path d="M40 170 L280 280 L510 130 L760 260 L1040 100 L1320 230 L1570 90" />
          <path d="M110 690 L360 540 L630 700 L900 490 L1190 650 L1500 450" />
          <path d="M280 280 L360 540 M510 130 L630 700 M760 260 L900 490 M1040 100 L1190 650 M1320 230 L1500 450" />
        </g>
        <g className="network-nodes">
          <circle cx="40" cy="170" r="4" /><circle cx="280" cy="280" r="5" /><circle cx="510" cy="130" r="4" />
          <circle cx="760" cy="260" r="5" /><circle cx="1040" cy="100" r="4" /><circle cx="1320" cy="230" r="5" /><circle cx="1570" cy="90" r="4" />
          <circle cx="110" cy="690" r="4" /><circle cx="360" cy="540" r="5" /><circle cx="630" cy="700" r="4" />
          <circle cx="900" cy="490" r="5" /><circle cx="1190" cy="650" r="4" /><circle cx="1500" cy="450" r="5" />
        </g>
      </svg>
      <div className="orb orb-sky" style={{ width: 640, height: 640, left: -200, top: -180 }} />
      <div className="orb orb-teal" style={{ width: 700, height: 700, right: -220, bottom: -240 }} />
      <div className="orb orb-coral" style={{ width: 380, height: 380, left: "46%", top: "40%" }} />
    </div>
  );
}

export function Heading({ label, title, children }: { label?: string; title: string; children?: ReactNode }) {
  return (
    <div className="row row-between wrap" style={{ alignItems: "flex-end" }}>
      <div>
        {label && <div className="label">{label}</div>}
        <h1 className="h page-title">{title}</h1>
      </div>
      {children}
    </div>
  );
}

export function todayString(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
