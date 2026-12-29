import { PATTERNS } from "../../workspace/ink/patterns.js";

export function StrokeSample({ pattern, color, width, opacity = 1, marker = false, mini = false }) {
  const weight = mini ? (marker ? 9 : 4) : Math.min(16, 2.5 + width * (marker ? 2 : 1.35));
  return <svg className="ink-sample" viewBox={mini ? "0 0 58 24" : "0 0 152 38"} aria-hidden="true">
    <path fill="none" stroke={color} strokeLinecap={pattern === "flat" || pattern === "blocks" ? "butt" : "round"} strokeWidth={weight} opacity={opacity}
      strokeDasharray={PATTERNS[pattern]?.map(part => part * weight).join(" ")}
      d={mini ? "M4 13H54" : marker ? "M12 23L140 15" : "M12 25C40 -8 45 42 79 22S107 32 140 12"} />
  </svg>;
}
