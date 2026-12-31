import { useId } from "react";

/**
 * Glossy 3D inline SVG illustrations for Lock-in Ranked 0.1.7:
 * - RankedTrophyArt: 3D golden trophy on cobalt pedestal for the main standing hero card
 * - RankedMedalArt: 3D Gold (1st), Silver (2nd), and Bronze (3rd) podium medals
 * CSP-safe (no data: URIs), crisp on Retina/iPad, balanced in Light & Dark modes.
 */
export function RankedTrophyArt({ className = "" }) {
  const uid = useId().replace(/:/g, "");
  const g = (name) => `${uid}-${name}`;

  return (
    <svg
      className={className ? `ranked-3d-art ${className}` : "ranked-3d-art"}
      data-ranked-art="trophy"
      viewBox="0 0 124 114"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#071338" stopOpacity=".46" />
          <stop offset="100%" stopColor="#071338" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={g("gold")} cx="32%" cy="22%" r="76%">
          <stop offset="0%" stopColor="#fff8c9" />
          <stop offset="42%" stopColor="#ffcf44" />
          <stop offset="84%" stopColor="#e6890f" />
          <stop offset="100%" stopColor="#ad5500" />
        </radialGradient>
        <linearGradient id={g("goldSide")} x1="20" y1="20" x2="104" y2="92" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f8bc3e" />
          <stop offset="100%" stopColor="#b05b04" />
        </linearGradient>
        <linearGradient id={g("base")} x1="34" y1="78" x2="90" y2="98" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7ea4ff" />
          <stop offset="55%" stopColor="#3562e6" />
          <stop offset="100%" stopColor="#1b3a9c" />
        </linearGradient>
      </defs>

      <ellipse cx="62" cy="102" rx="40" ry="7.5" fill={`url(#${g("sh")})`} />

      {/* Cup handles */}
      <path d="M35 28H22C22 44 28 54 40 57" stroke={`url(#${g("goldSide")})`} strokeWidth="7.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M89 28H102C102 44 96 54 84 57" stroke={`url(#${g("goldSide")})`} strokeWidth="7.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M34 28H23.5C23.5 42 28.5 50.5 38 54" stroke="#ffe485" strokeWidth="2.4" strokeLinecap="round" opacity=".68" />

      {/* Stem & royal-blue 3D pedestal */}
      <rect x="54" y="68" width="16" height="14" rx="5" fill={`url(#${g("goldSide")})`} />
      <rect x="37" y="80" width="50" height="15" rx="7.5" fill={`url(#${g("base")})`} stroke="#a7c4ff" strokeOpacity=".55" strokeWidth="1.2" />
      <rect x="44" y="82.5" width="36" height="4" rx="2" fill="#ffffff" opacity=".32" />

      {/* Main cup */}
      <path d="M32 20H92V42C92 59 78.6 71 62 71C45.4 71 32 59 32 42V20Z" fill={`url(#${g("gold")})`} />
      <rect x="29" y="15" width="66" height="9.5" rx="4.75" fill={`url(#${g("gold")})`} stroke="#fff7c4" strokeOpacity=".82" strokeWidth="1.2" />
      <ellipse cx="46" cy="36" rx="5.5" ry="12.5" transform="rotate(-12 46 36)" fill="#ffffff" opacity=".44" />

      {/* Embossed star */}
      <path d="M62 31L66 39L74.8 40.3L68.4 46.5L69.9 55.2L62 51.1L54.1 55.2L55.6 46.5L49.2 40.3L58 39L62 31Z" fill="#ffffff" opacity=".95" />

      {/* Sparkles */}
      <path d="M22 18L23.8 22.8L28.6 24.6L23.8 26.4L22 31.2L20.2 26.4L15.4 24.6L20.2 22.8Z" fill="#fff7c2" opacity=".9" />
      <path d="M104 16L105.4 19.6L109 21L105.4 22.4L104 26L102.6 22.4L99 21L102.6 19.6Z" fill="#ffffff" opacity=".82" />
    </svg>
  );
}

/**
 * Glossy 3D podium medal (1 = Gold, 2 = Silver, 3 = Bronze)
 * @param {{ rank: 1 | 2 | 3, className?: string }} props
 */
export function RankedMedalArt({ rank = 1, className = "" }) {
  const uid = useId().replace(/:/g, "");
  const g = (name) => `${uid}-${name}`;

  const palettes = {
    1: {
      face: ["#fff9cc", "#ffd247", "#e88b0e", "#ab5200"],
      rim: ["#ffe37d", "#c66c06"],
      ribbonL: ["#6c95ff", "#2a54d1"],
      ribbonR: ["#4a76f2", "#1c3da6"],
      ink: "#7b3800",
      highlight: "#fff7c2"
    },
    2: {
      face: ["#ffffff", "#e5ecf7", "#9fb0ca", "#64748b"],
      rim: ["#f1f5f9", "#6b7c96"],
      ribbonL: ["#7ca0ff", "#345ad6"],
      ribbonR: ["#5077eb", "#2343ad"],
      ink: "#334155",
      highlight: "#ffffff"
    },
    3: {
      face: ["#ffe4cc", "#e89454", "#bc6023", "#7d360d"],
      rim: ["#f6b37d", "#8d4112"],
      ribbonL: ["#6c95ff", "#2a54d1"],
      ribbonR: ["#4a76f2", "#1c3da6"],
      ink: "#5e2506",
      highlight: "#ffe8d1"
    }
  };
  const p = palettes[rank] || palettes[1];

  return (
    <svg
      className={className ? `ranked-medal-3d ${className}` : "ranked-medal-3d"}
      data-ranked-medal={rank}
      viewBox="0 0 64 72"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={g("face")} cx="32%" cy="24%" r="76%">
          <stop offset="0%" stopColor={p.face[0]} />
          <stop offset="40%" stopColor={p.face[1]} />
          <stop offset="82%" stopColor={p.face[2]} />
          <stop offset="100%" stopColor={p.face[3]} />
        </radialGradient>
        <linearGradient id={g("rim")} x1="12" y1="22" x2="52" y2="66" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={p.rim[0]} />
          <stop offset="100%" stopColor={p.rim[1]} />
        </linearGradient>
        <linearGradient id={g("ribL")} x1="16" y1="4" x2="34" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={p.ribbonL[0]} />
          <stop offset="100%" stopColor={p.ribbonL[1]} />
        </linearGradient>
        <linearGradient id={g("ribR")} x1="48" y1="4" x2="30" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={p.ribbonR[0]} />
          <stop offset="100%" stopColor={p.ribbonR[1]} />
        </linearGradient>
      </defs>

      {/* Crossed satin ribbon */}
      <path d="M16 6H27L35 28H24L16 6Z" fill={`url(#${g("ribL")})`} />
      <path d="M48 6H37L29 28H40L48 6Z" fill={`url(#${g("ribR")})`} />

      {/* 3D extruded coin disc */}
      <circle cx="32" cy="46.5" r="21" fill={`url(#${g("rim")})`} />
      <circle cx="32" cy="43.5" r="21" fill={`url(#${g("face")})`} stroke={p.highlight} strokeOpacity=".85" strokeWidth="1.3" />
      <circle cx="32" cy="43.5" r="15.5" stroke={p.highlight} strokeOpacity=".55" strokeWidth="1.5" fill="none" />

      {/* Specular shine */}
      <ellipse cx="24" cy="33" rx="6.5" ry="3.2" transform="rotate(-26 24 33)" fill="#ffffff" opacity=".46" />

      {/* Crisp embossed rank number */}
      <text
        x="32"
        y="49.5"
        textAnchor="middle"
        fill={p.ink}
        fontSize="18"
        fontWeight="900"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        {rank}
      </text>
    </svg>
  );
}
