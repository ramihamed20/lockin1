import { useId } from "react";

/**
 * Compact glossy 3D emblem for unified assessment results across Lab, Normal,
 * Exam, and Written modes. Rendered as CSP-safe inline SVG matching the
 * Lock-in 3D illustration system.
 *
 * @param {{ tone?: "success" | "accent" | "warning" | "danger" | string, className?: string }} props
 */
export function AssessmentResultArt({ tone = "accent", className = "" }) {
  const uid = useId().replace(/:/g, "");
  const g = (name) => `${uid}-${name}`;
  const variant = tone === "success" ? "trophy" : tone === "warning" || tone === "danger" ? "target" : "medal";

  return (
    <svg
      className={className ? `assessment-result-art ${className}` : "assessment-result-art"}
      data-result-art={variant}
      viewBox="0 0 88 88"
      width="68"
      height="68"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#0f1d5c" stopOpacity=".26" />
          <stop offset="100%" stopColor="#0f1d5c" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={g("gold")} cx="32%" cy="24%" r="74%">
          <stop offset="0%" stopColor="#fff6bd" />
          <stop offset="46%" stopColor="#ffca38" />
          <stop offset="86%" stopColor="#df7a00" />
          <stop offset="100%" stopColor="#a64b00" />
        </radialGradient>
        <linearGradient id={g("cobalt")} x1="16" y1="14" x2="74" y2="76" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7292ff" />
          <stop offset="54%" stopColor="#355ce0" />
          <stop offset="100%" stopColor="#1e3aa8" />
        </linearGradient>
        <radialGradient id={g("mint")} cx="32%" cy="24%" r="74%">
          <stop offset="0%" stopColor="#a7f3d0" />
          <stop offset="50%" stopColor="#22c55e" />
          <stop offset="100%" stopColor="#047857" />
        </radialGradient>
        <linearGradient id={g("clay")} x1="16" y1="12" x2="72" y2="74" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="60%" stopColor="#eef2ff" />
          <stop offset="100%" stopColor="#c7d5ff" />
        </linearGradient>
      </defs>

      <ellipse cx="44" cy="79" rx="26" ry="5.5" fill={`url(#${g("sh")})`} />

      {variant === "trophy" && (
        <g>
          {/* Trophy handles */}
          <path d="M26 24H18C18 35 22 42 30 43" stroke={`url(#${g("gold")})`} strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M62 24H70C70 35 66 42 58 43" stroke={`url(#${g("gold")})`} strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
          {/* Pedestal */}
          <rect x="38" y="54" width="12" height="12" rx="4" fill={`url(#${g("gold")})`} />
          <rect x="27" y="64" width="34" height="10" rx="5" fill={`url(#${g("cobalt")})`} />
          <rect x="30" y="64" width="28" height="4" rx="2" fill="#89a8ff" opacity=".6" />
          {/* Cup body */}
          <path d="M25 18H63V34C63 45.6 54.5 55 44 55C33.5 55 25 45.6 25 34V18Z" fill={`url(#${g("gold")})`} />
          <ellipse cx="36" cy="28" rx="4.5" ry="9" transform="rotate(-14 36 28)" fill="#ffffff" opacity=".42" />
          {/* Sparkle star */}
          <path d="M44 26L46.3 31L51.8 31.7L47.8 35.5L48.8 41L44 38.3L39.2 41L40.2 35.5L36.2 31.7L41.7 31L44 26Z" fill="#ffffff" opacity=".92" />
          <circle cx="67" cy="14" r="3.5" fill={`url(#${g("mint")})`} />
        </g>
      )}

      {variant === "medal" && (
        <g>
          {/* Ribbon tails */}
          <path d="M32 48L24 73L34 68L41 75L44 54Z" fill={`url(#${g("cobalt")})`} />
          <path d="M56 48L64 73L54 68L47 75L44 54Z" fill="#5b7ef5" />
          {/* Glossy outer ring */}
          <circle cx="44" cy="36" r="24" fill="#182b78" opacity=".18" transform="translate(0 2.5)" />
          <circle cx="44" cy="36" r="23.5" fill={`url(#${g("cobalt")})`} />
          <circle cx="44" cy="36" r="18" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.2" />
          {/* Center golden star */}
          <path d="M44 24.5L47.4 31.4L55 32.5L49.5 37.8L50.8 45.4L44 41.8L37.2 45.4L38.5 37.8L33 32.5L40.6 31.4L44 24.5Z" fill={`url(#${g("gold")})`} />
        </g>
      )}

      {variant === "target" && (
        <g>
          {/* Concentric glossy target disc */}
          <circle cx="44" cy="44" r="26" fill="#182b78" opacity=".18" transform="translate(0 3)" />
          <circle cx="44" cy="44" r="25.5" fill={`url(#${g("cobalt")})`} />
          <circle cx="44" cy="44" r="18" fill={`url(#${g("clay")})`} />
          <circle cx="44" cy="44" r="10.5" fill={`url(#${g("gold")})`} />
          <ellipse cx="40.5" cy="40.5" rx="3.4" ry="2" transform="rotate(-28 40.5 40.5)" fill="#ffffff" opacity=".55" />
          {/* Dart arrow */}
          <path d="M68 20L47 41" stroke="#ffffff" strokeWidth="4.5" strokeLinecap="round" />
          <path d="M68 20L47 41" stroke={`url(#${g("cobalt")})`} strokeWidth="2.8" strokeLinecap="round" />
          <path d="M61 17L71 17L71 27L65 23L61 17Z" fill={`url(#${g("gold")})`} />
        </g>
      )}
    </svg>
  );
}
