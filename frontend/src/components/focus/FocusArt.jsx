import { useId } from "react";

/**
 * Glossy 3D inline SVG illustrations for Lock-in 0.1.7 Paper Workspace & Lock-in Mode:
 * - PaperSetupArt: 3D study sheet with tilted pencil and royal-blue timer badge
 * - LockInFocusArt: 3D royal-blue & gold focus stopwatch with subtle sparkles
 * CSP-safe (no data: URIs), crisp on Retina/iPad, balanced in Light & Dark modes.
 */
export function PaperSetupArt({ className = "" }) {
  const uid = useId().replace(/:/g, "");
  const g = (name) => `${uid}-${name}`;

  return (
    <svg
      className={className ? `focus-3d-art ${className}` : "focus-3d-art"}
      data-focus-art="paper-setup"
      viewBox="0 0 136 112"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#071338" stopOpacity=".42" />
          <stop offset="100%" stopColor="#071338" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("page")} x1="20" y1="14" x2="96" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="68%" stopColor="#eef4ff" />
          <stop offset="100%" stopColor="#d3e1ff" />
        </linearGradient>
        <linearGradient id={g("edge")} x1="24" y1="18" x2="98" y2="98" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#b8d1ff" />
          <stop offset="100%" stopColor="#6c93f5" />
        </linearGradient>
        <linearGradient id={g("pencil")} x1="82" y1="16" x2="112" y2="72" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffe580" />
          <stop offset="55%" stopColor="#f8b92e" />
          <stop offset="100%" stopColor="#d97706" />
        </linearGradient>
        <radialGradient id={g("clock")} cx="32%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#94bcff" />
          <stop offset="50%" stopColor="#3568e8" />
          <stop offset="100%" stopColor="#1b3ca8" />
        </radialGradient>
      </defs>

      <ellipse cx="66" cy="99" rx="44" ry="8" fill={`url(#${g("sh")})`} />

      {/* 3D Paper Sheet */}
      <g transform="rotate(-8 56 54)">
        <rect x="24" y="18" width="66" height="76" rx="16" fill={`url(#${g("edge")})`} transform="translate(3 4)" />
        <rect x="22" y="15" width="66" height="76" rx="16" fill={`url(#${g("page")})`} stroke="#ffffff" strokeWidth="1.5" />
        <rect x="33" y="29" width="30" height="6.5" rx="3.25" fill="#4f79f0" />
        <rect x="33" y="42" width="44" height="5.5" rx="2.75" fill="#a8c1fa" />
        <rect x="33" y="53" width="40" height="5.5" rx="2.75" fill="#f7c85c" opacity=".88" />
        <rect x="33" y="64" width="34" height="5.5" rx="2.75" fill="#c2d4fc" />
        <rect x="33" y="75" width="24" height="5.5" rx="2.75" fill="#d4e2ff" />
      </g>

      {/* Tilted 3D Pencil */}
      <g transform="rotate(24 96 44)">
        <rect x="89" y="12" width="13" height="54" rx="5" fill={`url(#${g("pencil")})`} />
        <rect x="89" y="12" width="13" height="10" rx="4" fill="#6b95ff" />
        <path d="M89 63L95.5 76L102 63H89Z" fill="#fde6c4" />
        <path d="M93.3 71.5L95.5 76L97.7 71.5H93.3Z" fill="#1e293b" />
        <rect x="91.5" y="24" width="3" height="34" rx="1.5" fill="#ffffff" opacity=".38" />
      </g>

      {/* Floating 3D Focus Clock Badge */}
      <g transform="translate(96 78)">
        <circle cx="0" cy="3" r="19" fill="#0d2266" opacity=".3" />
        <circle cx="0" cy="0" r="19" fill={`url(#${g("clock")})`} stroke="#ffffff" strokeOpacity=".75" strokeWidth="1.4" />
        <circle cx="0" cy="0" r="13.5" fill="#f4f8ff" />
        <path d="M0 -8V0L5.5 3.5" stroke="#1e40af" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="0" cy="0" r="2" fill="#2563eb" />
      </g>
    </svg>
  );
}

export function LockInFocusArt({ className = "" }) {
  const uid = useId().replace(/:/g, "");
  const g = (name) => `${uid}-${name}`;

  return (
    <svg
      className={className ? `focus-3d-art ${className}` : "focus-3d-art"}
      data-focus-art="lockin-stopwatch"
      viewBox="0 0 144 134"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#050e2e" stopOpacity=".52" />
          <stop offset="100%" stopColor="#050e2e" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("bodyRim")} x1="30" y1="24" x2="114" y2="116" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7ba4ff" />
          <stop offset="52%" stopColor="#2f5ee6" />
          <stop offset="100%" stopColor="#163291" />
        </linearGradient>
        <radialGradient id={g("bodyFace")} cx="30%" cy="22%" r="76%">
          <stop offset="0%" stopColor="#b5d0ff" />
          <stop offset="44%" stopColor="#4c7cf5" />
          <stop offset="100%" stopColor="#1d44bd" />
        </radialGradient>
        <linearGradient id={g("dial")} x1="40" y1="36" x2="104" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="72%" stopColor="#eef4ff" />
          <stop offset="100%" stopColor="#d4e3ff" />
        </linearGradient>
        <radialGradient id={g("gold")} cx="32%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#fff7c2" />
          <stop offset="46%" stopColor="#ffca3a" />
          <stop offset="100%" stopColor="#d97706" />
        </radialGradient>
      </defs>

      <ellipse cx="72" cy="121" rx="44" ry="8.5" fill={`url(#${g("sh")})`} />

      {/* Top crown & side pusher */}
      <g transform="rotate(-8 72 72)">
        <rect x="61" y="13" width="22" height="10" rx="5" fill={`url(#${g("gold")})`} stroke="#fff5bd" strokeOpacity=".75" strokeWidth="1" />
        <rect x="67" y="21" width="10" height="8" rx="3" fill="#4f79f0" />
        <rect x="102" y="28" width="12" height="9" rx="4" transform="rotate(34 102 28)" fill={`url(#${g("gold")})`} />

        {/* 3D Extruded Stopwatch Shell */}
        <circle cx="75" cy="75" r="44" fill={`url(#${g("bodyRim")})`} />
        <circle cx="72" cy="72" r="44" fill={`url(#${g("bodyFace")})`} stroke="#c2d9ff" strokeOpacity=".72" strokeWidth="1.6" />

        {/* Inner Glossy Dial */}
        <circle cx="72" cy="72" r="33.5" fill={`url(#${g("dial")})`} stroke="#ffffff" strokeWidth="1.4" />

        {/* Active focus progress arc */}
        <path
          d="M72 45 A27 27 0 0 1 98.5 67"
          stroke="#2563eb"
          strokeWidth="4.8"
          strokeLinecap="round"
        />

        {/* Tick marks */}
        <path d="M72 42.5V46M72 98V101.5M42.5 72H46M98 72H101.5" stroke="#94b0eb" strokeWidth="2.6" strokeLinecap="round" />

        {/* Hands */}
        <path d="M72 52V72L86 79" stroke="#172d73" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="72" cy="72" r="4.2" fill="#2563eb" stroke="#ffffff" strokeWidth="1.5" />

        {/* Specular gloss reflection */}
        <ellipse cx="54" cy="49" rx="11" ry="5" transform="rotate(-32 54 49)" fill="#ffffff" opacity=".46" />
      </g>

      {/* Crisp subtle sparkles */}
      <path d="M118 28L120.6 34.8L127.4 37.4L120.6 40L118 46.8L115.4 40L108.6 37.4L115.4 34.8Z" fill={`url(#${g("gold")})`} />
      <path d="M24 80L25.8 84.6L30.4 86.4L25.8 88.2L24 92.8L22.2 88.2L17.6 86.4L22.2 84.6Z" fill="#c7dbff" opacity=".9" />
    </svg>
  );
}
