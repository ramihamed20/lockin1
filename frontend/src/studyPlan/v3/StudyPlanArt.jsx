import { useId } from "react";

/**
 * Cohesive glossy 3D blue educational illustrations for Study Plan 3.0
 * (Calendar hero/plan mark, Open Book reading task, Stacked Sheets questions/progress).
 * Inline SVG with scoped gradient IDs to stay CSP-safe and crisp on all displays.
 *
 * @param {{ variant: "calendar" | "book" | "sheets", className?: string }} props
 */
export function StudyPlanArt({ variant = "calendar", className = "" }) {
  const uid = useId().replace(/:/g, "");
  const g = (name) => `${uid}-${name}`;

  return (
    <svg
      className={className ? `sp3-3d-art ${className}` : "sp3-3d-art"}
      data-sp3-art={variant}
      viewBox="0 0 140 120"
      width="140"
      height="120"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      {variant === "calendar" && <CalendarArt g={g} />}
      {variant === "book" && <OpenBookArt g={g} />}
      {variant === "sheets" && <StackedSheetsArt g={g} />}
    </svg>
  );
}

function CalendarArt({ g }) {
  return (
    <>
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#12286b" stopOpacity=".36" />
          <stop offset="100%" stopColor="#12286b" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("side")} x1="20" y1="26" x2="114" y2="112" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8baaf8" />
          <stop offset="100%" stopColor="#3b5bdb" />
        </linearGradient>
        <linearGradient id={g("body")} x1="18" y1="20" x2="108" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="58%" stopColor="#eef4ff" />
          <stop offset="100%" stopColor="#cddcff" />
        </linearGradient>
        <linearGradient id={g("head")} x1="20" y1="22" x2="110" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6a95ff" />
          <stop offset="52%" stopColor="#3563e8" />
          <stop offset="100%" stopColor="#2146ba" />
        </linearGradient>
        <linearGradient id={g("ring")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="60%" stopColor="#dce7ff" />
          <stop offset="100%" stopColor="#8aa6e8" />
        </linearGradient>
        <radialGradient id={g("gold")} cx="32%" cy="26%" r="74%">
          <stop offset="0%" stopColor="#fff4b0" />
          <stop offset="46%" stopColor="#ffca3a" />
          <stop offset="88%" stopColor="#e58000" />
          <stop offset="100%" stopColor="#b35400" />
        </radialGradient>
        <radialGradient id={g("mint")} cx="30%" cy="26%" r="74%">
          <stop offset="0%" stopColor="#a7f3d0" />
          <stop offset="48%" stopColor="#22c55e" />
          <stop offset="100%" stopColor="#047857" />
        </radialGradient>
      </defs>

      <ellipse cx="70" cy="109" rx="46" ry="8.5" fill={`url(#${g("sh")})`} />

      <g transform="rotate(-7 68 62)">
        <rect x="23" y="29" width="88" height="76" rx="22" fill={`url(#${g("side")})`} />
        <rect x="19" y="24" width="88" height="76" rx="22" fill={`url(#${g("body")})`} />
        <rect x="20" y="25" width="86" height="74" rx="21" stroke="#ffffff" strokeOpacity=".92" strokeWidth="1.5" />

        <path d="M19 44C19 32.95 27.95 24 39 24H87C98.05 24 107 32.95 107 44V49H19V44Z" fill={`url(#${g("head")})`} />
        <path d="M31 31C46 27 76 27 94 30" stroke="#ffffff" strokeOpacity=".4" strokeWidth="3" strokeLinecap="round" />

        <rect x="38" y="14" width="10" height="22" rx="5" fill={`url(#${g("ring")})`} stroke="#ffffff" strokeWidth="1.2" />
        <rect x="78" y="14" width="10" height="22" rx="5" fill={`url(#${g("ring")})`} stroke="#ffffff" strokeWidth="1.2" />

        {/* Day grid blocks */}
        <rect x="31" y="59" width="15" height="12" rx="4.5" fill="#bfd0f7" />
        <rect x="52" y="59" width="15" height="12" rx="4.5" fill="#bfd0f7" />
        <rect x="73" y="59" width="15" height="12" rx="4.5" fill="#bfd0f7" />
        <rect x="31" y="76" width="15" height="12" rx="4.5" fill="#cbd9fa" />
        <rect x="52" y="76" width="15" height="12" rx="4.5" fill="#cbd9fa" />
        <rect x="73" y="76" width="15" height="12" rx="4.5" fill={`url(#${g("mint")})`} />
      </g>

      <g transform="translate(102 83)">
        <circle cx="0" cy="4" r="20" fill="#10205c" opacity=".26" />
        <circle cx="0" cy="0" r="20" fill={`url(#${g("gold")})`} />
        <ellipse cx="-6.5" cy="-7" rx="6.5" ry="3.8" transform="rotate(-28 -6.5 -7)" fill="#ffffff" opacity=".48" />
        <path d="M-8 0.6L-2.4 6.2L8.4 -5.4" stroke="#ffffff" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </>
  );
}

function OpenBookArt({ g }) {
  return (
    <>
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#14296b" stopOpacity=".30" />
          <stop offset="100%" stopColor="#14296b" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("cover")} x1="16" y1="24" x2="120" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7ba4ff" />
          <stop offset="100%" stopColor="#325cd9" />
        </linearGradient>
        <linearGradient id={g("leftPage")} x1="20" y1="24" x2="70" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#dce7ff" />
        </linearGradient>
        <linearGradient id={g("rightPage")} x1="70" y1="24" x2="120" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f8faff" />
          <stop offset="100%" stopColor="#d2e0ff" />
        </linearGradient>
        <radialGradient id={g("gold")} cx="32%" cy="24%" r="74%">
          <stop offset="0%" stopColor="#fff4b0" />
          <stop offset="46%" stopColor="#ffca38" />
          <stop offset="88%" stopColor="#e07c00" />
          <stop offset="100%" stopColor="#a84e00" />
        </radialGradient>
      </defs>

      <ellipse cx="68" cy="107" rx="46" ry="8" fill={`url(#${g("sh")})`} />

      {/* Back cover base */}
      <path
        d="M18 35C18 28.5 23.5 24 30 24H58C64 24 68 27 70 31C72 27 76 24 82 24H110C116.5 24 122 28.5 122 35V89C122 95.5 116.5 100 110 100H80C75 100 72 102 70 105C68 102 65 100 60 100H30C23.5 100 18 95.5 18 89V35Z"
        fill={`url(#${g("cover")})`}
      />

      {/* Left glossy page */}
      <path
        d="M23 31C23 26.5 27 23 32 23H58C64.5 23 69 27.5 70 34V96C68.5 92.5 64 90 58 90H32C27 90 23 86.5 23 81.5V31Z"
        fill={`url(#${g("leftPage")})`}
        stroke="#ffffff"
        strokeWidth="1.4"
      />
      {/* Right glossy page */}
      <path
        d="M117 31C117 26.5 113 23 108 23H82C75.5 23 71 27.5 70 34V96C71.5 92.5 76 90 82 90H108C113 90 117 86.5 117 81.5V31Z"
        fill={`url(#${g("rightPage")})`}
        stroke="#ffffff"
        strokeWidth="1.4"
      />

      {/* Center fold */}
      <path d="M70 33V95" stroke="#99b6f5" strokeWidth="2.2" strokeLinecap="round" />

      {/* Content lines */}
      <rect x="33" y="40" width="26" height="6" rx="3" fill="#9fbaf7" />
      <rect x="33" y="53" width="28" height="6" rx="3" fill="#bed1fb" />
      <rect x="33" y="66" width="22" height="6" rx="3" fill="#bed1fb" />

      <rect x="81" y="40" width="26" height="6" rx="3" fill="#9fbaf7" />
      <rect x="81" y="53" width="24" height="6" rx="3" fill="#bed1fb" />
      <rect x="81" y="66" width="18" height="6" rx="3" fill="#bed1fb" />

      {/* Small golden badge */}
      <g transform="translate(106 88)">
        <circle cx="0" cy="3" r="16" fill="#10205c" opacity=".24" />
        <circle cx="0" cy="0" r="16" fill={`url(#${g("gold")})`} />
        <ellipse cx="-5" cy="-5.5" rx="5" ry="3" transform="rotate(-28 -5 -5.5)" fill="#ffffff" opacity=".48" />
        <path d="M-6 0.4L-1.8 4.8L6.5 -4.2" stroke="#ffffff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </>
  );
}

function StackedSheetsArt({ g }) {
  return (
    <>
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#14296b" stopOpacity=".34" />
          <stop offset="100%" stopColor="#14296b" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("back")} x1="18" y1="14" x2="104" y2="106" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#92b4ff" />
          <stop offset="56%" stopColor="#4f78eb" />
          <stop offset="100%" stopColor="#2c4ec4" />
        </linearGradient>
        <linearGradient id={g("edge")} x1="34" y1="20" x2="116" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#a7c2ff" />
          <stop offset="100%" stopColor="#4067d8" />
        </linearGradient>
        <linearGradient id={g("card")} x1="32" y1="16" x2="112" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="60%" stopColor="#f1f5ff" />
          <stop offset="100%" stopColor="#cfe0ff" />
        </linearGradient>
        <linearGradient id={g("bar")} x1="48" y1="34" x2="96" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#5b86f5" />
          <stop offset="100%" stopColor="#2c53d4" />
        </linearGradient>
        <radialGradient id={g("orb")} cx="32%" cy="24%" r="74%">
          <stop offset="0%" stopColor="#85aaff" />
          <stop offset="48%" stopColor="#3561e6" />
          <stop offset="100%" stopColor="#1f3da8" />
        </radialGradient>
      </defs>

      <ellipse cx="72" cy="109" rx="46" ry="8.5" fill={`url(#${g("sh")})`} />

      <g transform="rotate(-11 58 62)">
        <rect x="20" y="20" width="76" height="82" rx="19" fill={`url(#${g("back")})`} />
        <path d="M32 28C46 24 68 24 84 26" stroke="#ffffff" strokeOpacity=".38" strokeWidth="3" strokeLinecap="round" />
      </g>

      <g transform="rotate(6 76 58)">
        <rect x="37" y="20" width="76" height="82" rx="20" fill={`url(#${g("edge")})`} />
        <rect x="34" y="16" width="76" height="82" rx="20" fill={`url(#${g("card")})`} />
        <rect x="35" y="17" width="74" height="80" rx="19" stroke="#ffffff" strokeOpacity=".92" strokeWidth="1.5" />

        <rect x="48" y="34" width="32" height="8" rx="4" fill={`url(#${g("bar")})`} />
        <rect x="48" y="50" width="48" height="7.5" rx="3.75" fill="#afc6fa" />
        <rect x="48" y="65" width="40" height="7.5" rx="3.75" fill="#c3d5fc" />
        <rect x="48" y="80" width="26" height="6.5" rx="3.25" fill="#d4e2fe" />
      </g>

      <g transform="translate(103 86)">
        <circle cx="0" cy="4" r="19" fill="#10205c" opacity=".28" />
        <circle cx="0" cy="0" r="19" fill={`url(#${g("orb")})`} />
        <ellipse cx="-6" cy="-6.5" rx="6" ry="3.5" transform="rotate(-28 -6 -6.5)" fill="#ffffff" opacity=".46" />
        <path d="M-7.5 0.5L-2.2 5.8L7.8 -5.2" stroke="#ffffff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </>
  );
}
