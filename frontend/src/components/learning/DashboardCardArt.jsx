import { useId } from "react";

/**
 * Cohesive glossy 3D educational illustrations for the three primary Dashboard
 * cards (Last Open Sheet, Study Plan, Review). Rendered as inline SVG so they
 * never depend on `data:` image URIs (blocked by strict `img-src 'self' blob:`
 * CSP), scale crisply on Retina/iPad displays, and work in light & dark themes.
 *
 * @param {{ variant: "sheet" | "plan" | "review" | "review-center", className?: string }} props
 */
export function DashboardCardArt({ variant, className = "" }) {
  const uid = useId().replace(/:/g, "");
  const g = (name) => `${uid}-${name}`;

  return (
    <svg
      className={className ? `dashboard-3d-art ${className}` : "dashboard-3d-art"}
      data-dashboard-art={variant}
      viewBox="0 0 140 120"
      width="140"
      height="120"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      {variant === "sheet" && <LastOpenSheetArt g={g} />}
      {variant === "plan" && <StudyPlanArt g={g} />}
      {variant === "review" && <ReviewArt g={g} />}
      {variant === "review-center" && <ReviewCenterArt g={g} />}
    </svg>
  );
}

function LastOpenSheetArt({ g }) {
  return (
    <>
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#14094a" stopOpacity=".48" />
          <stop offset="100%" stopColor="#14094a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("back")} x1="18" y1="12" x2="108" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#b5a6ff" />
          <stop offset="58%" stopColor="#6f52f5" />
          <stop offset="100%" stopColor="#4326bd" />
        </linearGradient>
        <linearGradient id={g("edge")} x1="34" y1="22" x2="118" y2="112" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#9ea5ff" />
          <stop offset="100%" stopColor="#483ac2" />
        </linearGradient>
        <linearGradient id={g("page")} x1="32" y1="14" x2="116" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="62%" stopColor="#f1f3ff" />
          <stop offset="100%" stopColor="#cdd5ff" />
        </linearGradient>
        <linearGradient id={g("ribbon")} x1="82" y1="14" x2="102" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fff199" />
          <stop offset="48%" stopColor="#ffbe26" />
          <stop offset="100%" stopColor="#d97100" />
        </linearGradient>
        <linearGradient id={g("bar")} x1="48" y1="36" x2="94" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#816bff" />
          <stop offset="100%" stopColor="#553be0" />
        </linearGradient>
        <radialGradient id={g("orb")} cx="32%" cy="26%" r="74%">
          <stop offset="0%" stopColor="#fff5b5" />
          <stop offset="46%" stopColor="#ffc933" />
          <stop offset="88%" stopColor="#e57d00" />
          <stop offset="100%" stopColor="#ad4c00" />
        </radialGradient>
        <radialGradient id={g("mint")} cx="30%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#b8f8dc" />
          <stop offset="52%" stopColor="#34d399" />
          <stop offset="100%" stopColor="#047857" />
        </radialGradient>
      </defs>

      <ellipse cx="74" cy="109" rx="48" ry="9.5" fill={`url(#${g("sh")})`} />

      {/* Back layered sheet for depth */}
      <g transform="rotate(-11 60 62)">
        <rect x="20" y="19" width="76" height="84" rx="19" fill={`url(#${g("back")})`} />
        <path d="M32 27C46 23 68 23 84 25" stroke="#ffffff" strokeOpacity=".38" strokeWidth="3" strokeLinecap="round" />
      </g>

      {/* Primary glossy 3D sheet */}
      <g transform="rotate(6 76 60)">
        <rect x="38" y="20" width="78" height="86" rx="20" fill={`url(#${g("edge")})`} />
        <rect x="35" y="16" width="78" height="86" rx="20" fill={`url(#${g("page")})`} />
        <rect x="36" y="17" width="76" height="84" rx="19" stroke="#ffffff" strokeOpacity=".92" strokeWidth="1.5" />

        {/* Glossy golden bookmark ribbon */}
        <path d="M84 16H101V49L92.5 41.5L84 49V16Z" fill={`url(#${g("ribbon")})`} />
        <path d="M88.5 20V38" stroke="#ffffff" strokeOpacity=".58" strokeWidth="2.4" strokeLinecap="round" />

        {/* Structured study content lines + highlight bar */}
        <rect x="48" y="36" width="28" height="8.5" rx="4.25" fill={`url(#${g("bar")})`} />
        <rect x="48" y="52" width="52" height="8" rx="4" fill="#c3cbfc" />
        <rect x="48" y="67" width="44" height="8" rx="4" fill="#d0d7ff" />
        <rect x="48" y="82" width="32" height="6.5" rx="3.25" fill={`url(#${g("mint")})`} opacity=".88" />
        <path d="M44 26V48" stroke="#ffffff" strokeOpacity=".65" strokeWidth="2.5" strokeLinecap="round" />
      </g>

      {/* Floating 3D golden resume orb */}
      <g transform="translate(36 84)">
        <circle cx="0" cy="4" r="16.5" fill="#180d5e" opacity=".30" />
        <circle cx="0" cy="0" r="16.5" fill={`url(#${g("orb")})`} />
        <ellipse cx="-5" cy="-6" rx="5.5" ry="3.2" transform="rotate(-28 -5 -6)" fill="#ffffff" opacity=".52" />
        <path d="M-3.5 -5.5L6.5 0L-3.5 5.5V-5.5Z" fill="#ffffff" opacity=".96" stroke="#ffffff" strokeWidth="1.4" strokeLinejoin="round" />
      </g>
    </>
  );
}

function StudyPlanArt({ g }) {
  return (
    <>
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#081a5e" stopOpacity=".46" />
          <stop offset="100%" stopColor="#081a5e" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("side")} x1="20" y1="28" x2="116" y2="116" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7a98f8" />
          <stop offset="100%" stopColor="#354cc4" />
        </linearGradient>
        <linearGradient id={g("body")} x1="18" y1="20" x2="110" y2="112" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="56%" stopColor="#e6eeff" />
          <stop offset="100%" stopColor="#b9cdff" />
        </linearGradient>
        <linearGradient id={g("head")} x1="20" y1="22" x2="108" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8d78ff" />
          <stop offset="55%" stopColor="#5b40e8" />
          <stop offset="100%" stopColor="#3922b0" />
        </linearGradient>
        <linearGradient id={g("ring")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="55%" stopColor="#d8e3ff" />
          <stop offset="100%" stopColor="#7b93e0" />
        </linearGradient>
        <radialGradient id={g("gold")} cx="32%" cy="26%" r="74%">
          <stop offset="0%" stopColor="#fff2a6" />
          <stop offset="46%" stopColor="#ffca3a" />
          <stop offset="88%" stopColor="#e58000" />
          <stop offset="100%" stopColor="#b35400" />
        </radialGradient>
        <radialGradient id={g("mint")} cx="30%" cy="26%" r="74%">
          <stop offset="0%" stopColor="#b5f8da" />
          <stop offset="48%" stopColor="#2dd496" />
          <stop offset="100%" stopColor="#047857" />
        </radialGradient>
      </defs>

      <ellipse cx="73" cy="109" rx="48" ry="9.5" fill={`url(#${g("sh")})`} />

      {/* Tilted 3D glossy study planner */}
      <g transform="rotate(-7 70 64)">
        <rect x="24" y="29" width="90" height="78" rx="22" fill={`url(#${g("side")})`} />
        <rect x="20" y="24" width="90" height="78" rx="22" fill={`url(#${g("body")})`} />
        <rect x="21" y="25" width="88" height="76" rx="21" stroke="#ffffff" strokeOpacity=".9" strokeWidth="1.5" />

        {/* Glossy header bar */}
        <path d="M20 44C20 32.95 28.95 24 40 24H90C101.05 24 110 32.95 110 44V49H20V44Z" fill={`url(#${g("head")})`} />
        <path d="M32 31C48 27 78 27 96 30" stroke="#ffffff" strokeOpacity=".38" strokeWidth="3" strokeLinecap="round" />

        {/* Sculpted binder rings */}
        <rect x="40" y="14" width="10" height="22" rx="5" fill={`url(#${g("ring")})`} stroke="#ffffff" strokeWidth="1.2" />
        <rect x="80" y="14" width="10" height="22" rx="5" fill={`url(#${g("ring")})`} stroke="#ffffff" strokeWidth="1.2" />

        {/* Day blocks: completed, highlighted focus block, upcoming */}
        <rect x="32" y="59" width="18" height="15" rx="6" fill={`url(#${g("mint")})`} />
        <path d="M37.5 66.5L40 69L44.8 63.5" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="56" y="59" width="18" height="15" rx="6" fill={`url(#${g("gold")})`} />
        <rect x="80" y="59" width="18" height="15" rx="6" fill="#cdd9ff" />

        <rect x="32" y="80" width="28" height="11" rx="5.5" fill="#c7d5ff" />
        <rect x="66" y="80" width="32" height="11" rx="5.5" fill="#dce5ff" />
      </g>

      {/* Floating 3D golden goal check badge */}
      <g transform="translate(103 84)">
        <circle cx="0" cy="4" r="19" fill="#0d1b5c" opacity=".30" />
        <circle cx="0" cy="0" r="19" fill={`url(#${g("gold")})`} />
        <ellipse cx="-6" cy="-7" rx="6.5" ry="3.8" transform="rotate(-28 -6 -7)" fill="#ffffff" opacity=".48" />
        <path d="M-7.5 0.5L-2.2 6L8 -5.5" stroke="#ffffff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </>
  );
}

function ReviewArt({ g }) {
  return (
    <>
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#4a0728" stopOpacity=".46" />
          <stop offset="100%" stopColor="#4a0728" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("back")} x1="18" y1="16" x2="104" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ff94c8" />
          <stop offset="55%" stopColor="#db2777" />
          <stop offset="100%" stopColor="#831843" />
        </linearGradient>
        <linearGradient id={g("edge")} x1="34" y1="22" x2="118" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f497c2" />
          <stop offset="100%" stopColor="#9d174d" />
        </linearGradient>
        <linearGradient id={g("card")} x1="32" y1="16" x2="114" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="58%" stopColor="#fff0f7" />
          <stop offset="100%" stopColor="#ffd1e6" />
        </linearGradient>
        <radialGradient id={g("orb")} cx="32%" cy="26%" r="74%">
          <stop offset="0%" stopColor="#c4b5fd" />
          <stop offset="48%" stopColor="#7c5cff" />
          <stop offset="100%" stopColor="#4222b8" />
        </radialGradient>
        <radialGradient id={g("gold")} cx="32%" cy="26%" r="74%">
          <stop offset="0%" stopColor="#fff5b5" />
          <stop offset="46%" stopColor="#ffc933" />
          <stop offset="90%" stopColor="#e57d00" />
          <stop offset="100%" stopColor="#b04e00" />
        </radialGradient>
      </defs>

      <ellipse cx="74" cy="109" rx="48" ry="9.5" fill={`url(#${g("sh")})`} />

      {/* Back fanned recall flashcard */}
      <g transform="rotate(-13 62 60)">
        <rect x="20" y="22" width="80" height="76" rx="20" fill={`url(#${g("back")})`} />
        <path d="M32 30C46 26 68 26 86 28" stroke="#ffffff" strokeOpacity=".36" strokeWidth="3" strokeLinecap="round" />
      </g>

      {/* Primary glossy 3D recall flashcard */}
      <g transform="rotate(7 78 58)">
        <rect x="37" y="22" width="80" height="78" rx="20" fill={`url(#${g("edge")})`} />
        <rect x="34" y="18" width="80" height="78" rx="20" fill={`url(#${g("card")})`} />
        <rect x="35" y="19" width="78" height="76" rx="19" stroke="#ffffff" strokeOpacity=".92" strokeWidth="1.5" />

        {/* Glossy golden star emblem */}
        <path
          d="M74 30L78.2 38.6L87.8 40L80.9 46.7L82.5 56.2L74 51.7L65.5 56.2L67.1 46.7L60.2 40L69.8 38.6L74 30Z"
          fill={`url(#${g("gold")})`}
        />

        {/* Recall prompt bars */}
        <rect x="49" y="65" width="50" height="7.5" rx="3.75" fill="#f082b4" opacity=".68" />
        <rect x="57" y="78" width="34" height="6.5" rx="3.25" fill="#f5a8cb" opacity=".78" />
      </g>

      {/* Floating 3D glossy violet spaced-repetition loop orb */}
      <g transform="translate(41 84)">
        <circle cx="0" cy="4" r="19.5" fill="#3d0b2c" opacity=".32" />
        <circle cx="0" cy="0" r="19.5" fill={`url(#${g("orb")})`} />
        <ellipse cx="-6" cy="-7" rx="6.5" ry="3.8" transform="rotate(-28 -6 -7)" fill="#ffffff" opacity=".42" />
        <path d="M-7 -2 A7.5 7.5 0 1 1 6.2 4.2" stroke="#ffffff" strokeWidth="3.5" strokeLinecap="round" />
        <path d="M-11 -4 L-7 0.5 L-2.5 -4.2" stroke="#ffffff" strokeWidth="3.3" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </>
  );
}

function ReviewCenterArt({ g }) {
  return (
    <>
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#172c6b" stopOpacity=".36" />
          <stop offset="100%" stopColor="#172c6b" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("back")} x1="18" y1="16" x2="104" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#99b6ff" />
          <stop offset="56%" stopColor="#587ff0" />
          <stop offset="100%" stopColor="#3152c7" />
        </linearGradient>
        <linearGradient id={g("edge")} x1="34" y1="22" x2="118" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#a9c2ff" />
          <stop offset="100%" stopColor="#4267d6" />
        </linearGradient>
        <linearGradient id={g("card")} x1="32" y1="16" x2="114" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="62%" stopColor="#f1f5ff" />
          <stop offset="100%" stopColor="#d2e0ff" />
        </linearGradient>
        <radialGradient id={g("badge")} cx="32%" cy="26%" r="74%">
          <stop offset="0%" stopColor="#85a8ff" />
          <stop offset="52%" stopColor="#3f68e0" />
          <stop offset="100%" stopColor="#2647b5" />
        </radialGradient>
        <radialGradient id={g("mint")} cx="32%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#8ef5cc" />
          <stop offset="48%" stopColor="#19b885" />
          <stop offset="100%" stopColor="#047857" />
        </radialGradient>
      </defs>

      <ellipse cx="74" cy="109" rx="48" ry="9" fill={`url(#${g("sh")})`} />

      {/* Back fanned cobalt recall card */}
      <g transform="rotate(-12 62 60)">
        <rect x="20" y="22" width="80" height="76" rx="20" fill={`url(#${g("back")})`} />
        <path d="M32 30C46 26 68 26 86 28" stroke="#ffffff" strokeOpacity=".38" strokeWidth="3" strokeLinecap="round" />
      </g>

      {/* Primary glossy 3D review card */}
      <g transform="rotate(7 78 58)">
        <rect x="37" y="22" width="80" height="78" rx="20" fill={`url(#${g("edge")})`} />
        <rect x="34" y="18" width="80" height="78" rx="20" fill={`url(#${g("card")})`} />
        <rect x="35" y="19" width="78" height="76" rx="19" stroke="#ffffff" strokeOpacity=".92" strokeWidth="1.5" />

        {/* Glossy cobalt check emblem */}
        <circle cx="74" cy="43" r="14.5" fill={`url(#${g("badge")})`} />
        <path d="M68.2 43.2L72.2 47.2L80.2 38.8" stroke="#ffffff" strokeWidth="3.3" strokeLinecap="round" strokeLinejoin="round" />

        {/* Review lines */}
        <rect x="50" y="66" width="48" height="7.5" rx="3.75" fill="#9fb9f7" opacity=".76" />
        <rect x="58" y="79" width="32" height="6.5" rx="3.25" fill="#b8ccf9" opacity=".82" />
      </g>

      {/* Floating 3D glossy emerald spaced-repetition loop orb */}
      <g transform="translate(42 84)">
        <circle cx="0" cy="4" r="19" fill="#064e3b" opacity=".28" />
        <circle cx="0" cy="0" r="19" fill={`url(#${g("mint")})`} />
        <ellipse cx="-5.5" cy="-6.5" rx="6.2" ry="3.5" transform="rotate(-28 -5.5 -6.5)" fill="#ffffff" opacity=".46" />
        <path d="M-7 -2 A7.2 7.2 0 1 1 6 4" stroke="#ffffff" strokeWidth="3.3" strokeLinecap="round" />
        <path d="M-10.8 -4 L-6.8 0.5 L-2.4 -4.1" stroke="#ffffff" strokeWidth="3.1" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </>
  );
}
