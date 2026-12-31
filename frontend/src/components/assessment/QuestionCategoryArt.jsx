import { useId } from "react";

/**
 * Glossy 3D inline SVG illustrations for the Questions hub cards (Lab, Exam
 * Questions, Normal Questions, Written Questions, Mix). Rendered as inline SVG
 * to stay compliant with strict `img-src 'self' blob:` CSP and scale crisply
 * across Phone, iPad, and Desktop in Light and Dark modes.
 *
 * @param {{ category: string, className?: string }} props
 */
export function QuestionCategoryArt({ category = "ai-sheet", className = "" }) {
  const uid = useId().replace(/:/g, "");
  const g = (name) => `${uid}-${name}`;
  const kind = category === "practice" ? "lab" : category;

  return (
    <svg
      className={className ? `qcat-3d-art ${className}` : "qcat-3d-art"}
      data-question-category-art={kind}
      viewBox="0 0 140 120"
      width="140"
      height="120"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#0f1d5c" stopOpacity=".30" />
          <stop offset="100%" stopColor="#0f1d5c" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("cobalt")} x1="22" y1="14" x2="114" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6c8cff" />
          <stop offset="52%" stopColor="#355ce0" />
          <stop offset="100%" stopColor="#1e3aa8" />
        </linearGradient>
        <linearGradient id={g("cobaltSoft")} x1="24" y1="18" x2="112" y2="106" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#a7bfff" />
          <stop offset="100%" stopColor="#5c7ef2" />
        </linearGradient>
        <linearGradient id={g("clay")} x1="24" y1="14" x2="114" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="58%" stopColor="#edf2ff" />
          <stop offset="100%" stopColor="#c7d6ff" />
        </linearGradient>
        <linearGradient id={g("side")} x1="24" y1="22" x2="114" y2="110" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8ca6fa" />
          <stop offset="100%" stopColor="#3655c9" />
        </linearGradient>
        <radialGradient id={g("gold")} cx="32%" cy="24%" r="74%">
          <stop offset="0%" stopColor="#fff4b0" />
          <stop offset="46%" stopColor="#ffca38" />
          <stop offset="88%" stopColor="#e07c00" />
          <stop offset="100%" stopColor="#a84e00" />
        </radialGradient>
        <radialGradient id={g("mint")} cx="30%" cy="24%" r="74%">
          <stop offset="0%" stopColor="#a7f3d0" />
          <stop offset="48%" stopColor="#22c55e" />
          <stop offset="100%" stopColor="#047857" />
        </radialGradient>
      </defs>

      <ellipse cx="70" cy="108" rx="44" ry="8.5" fill={`url(#${g("sh")})`} />

      {kind === "lab" && <LabMicroscopeArt g={g} />}
      {kind === "years" && <ExamCalendarArt g={g} />}
      {kind === "written" && <WrittenPencilArt g={g} />}
      {kind === "mix" && <MixShuffleArt g={g} />}
      {kind !== "lab" && kind !== "years" && kind !== "written" && kind !== "mix" && <NormalChecklistArt g={g} />}
    </svg>
  );
}

function LabMicroscopeArt({ g }) {
  return (
    <g>
      {/* Heavy curved cobalt C-arm */}
      <path
        d="M84 40C101 44 108 58 106 75C104 90 92 98 76 98H42"
        stroke={`url(#${g("cobalt")})`}
        strokeWidth="15"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M86 44C99 48 104 60 102 74"
        stroke="#ffffff"
        strokeOpacity=".30"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      {/* Base pedestal */}
      <rect x="33" y="92" width="66" height="14" rx="7" fill={`url(#${g("cobalt")})`} />
      <rect x="36" y="92" width="60" height="6" rx="3" fill={`url(#${g("cobaltSoft")})`} opacity=".78" />
      {/* Specimen stage */}
      <rect x="34" y="72" width="46" height="9" rx="4.5" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.2" />
      <rect x="44" y="68" width="24" height="4.5" rx="2.25" fill={`url(#${g("cobaltSoft")})`} />
      {/* Glossy angled microscope tube */}
      <g transform="rotate(34 72 44)">
        <rect x="61" y="16" width="22" height="50" rx="10" fill={`url(#${g("side")})`} transform="translate(2 2)" />
        <rect x="60" y="14" width="22" height="50" rx="10" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.4" />
        {/* Eyepiece cap */}
        <rect x="62" y="8" width="18" height="12" rx="5" fill={`url(#${g("cobalt")})`} />
        {/* Objective nosepiece */}
        <rect x="65" y="60" width="12" height="10" rx="4" fill={`url(#${g("cobaltSoft")})`} />
        <path d="M66 23V48" stroke="#ffffff" strokeOpacity=".75" strokeWidth="3" strokeLinecap="round" />
      </g>
      {/* Golden focus dial */}
      <circle cx="91" cy="58" r="11" fill="#182b78" opacity=".24" transform="translate(0 2.5)" />
      <circle cx="91" cy="58" r="10.5" fill={`url(#${g("gold")})`} />
      <ellipse cx="87.5" cy="54" rx="3.8" ry="2.2" transform="rotate(-26 87.5 54)" fill="#ffffff" opacity=".55" />
    </g>
  );
}

function ExamCalendarArt({ g }) {
  return (
    <g>
      {/* Calendar body with subtle 3D depth */}
      <rect x="29" y="25" width="76" height="76" rx="21" fill={`url(#${g("side")})`} transform="translate(2 3)" />
      <rect x="28" y="23" width="76" height="76" rx="21" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.5" />
      {/* Cobalt header */}
      <path d="M28 43C28 31.95 36.95 23 48 23H84C95.05 23 104 31.95 104 43V48H28V43Z" fill={`url(#${g("cobalt")})`} />
      <path d="M39 30C53 27 77 27 93 30" stroke="#ffffff" strokeOpacity=".34" strokeWidth="3" strokeLinecap="round" />
      {/* Binder rings */}
      <rect x="45" y="13" width="10" height="20" rx="5" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.3" />
      <rect x="77" y="13" width="10" height="20" rx="5" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.3" />
      {/* Calendar day grid pills */}
      <rect x="40" y="57" width="14" height="8" rx="4" fill="#b7cbff" />
      <rect x="59" y="57" width="14" height="8" rx="4" fill="#b7cbff" />
      <rect x="78" y="57" width="14" height="8" rx="4" fill="#c8d8ff" />
      <rect x="40" y="71" width="14" height="8" rx="4" fill="#b7cbff" />
      <rect x="59" y="71" width="14" height="8" rx="4" fill="#c8d8ff" />
      <rect x="40" y="84" width="22" height="7" rx="3.5" fill="#d3e0ff" />
      {/* Floating glossy emerald checkmark orb */}
      <g transform="translate(97 82)">
        <circle cx="0" cy="3.5" r="18" fill="#064e3b" opacity=".28" />
        <circle cx="0" cy="0" r="18" fill={`url(#${g("mint")})`} />
        <ellipse cx="-5.5" cy="-6.5" rx="6" ry="3.4" transform="rotate(-28 -5.5 -6.5)" fill="#ffffff" opacity=".46" />
        <path d="M-7 0.5L-2 5.5L7.5 -5" stroke="#ffffff" strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </g>
  );
}

function NormalChecklistArt({ g }) {
  return (
    <g>
      {/* Back cobalt layered card */}
      <g transform="rotate(-11 58 60)">
        <rect x="26" y="21" width="66" height="78" rx="18" fill={`url(#${g("cobaltSoft")})`} />
        <path d="M36 29C48 25 66 25 82 28" stroke="#ffffff" strokeOpacity=".34" strokeWidth="2.8" strokeLinecap="round" />
      </g>
      {/* Front glossy checklist card */}
      <g transform="rotate(6 74 58)">
        <rect x="40" y="19" width="68" height="82" rx="19" fill={`url(#${g("side")})`} transform="translate(2 3)" />
        <rect x="39" y="17" width="68" height="82" rx="19" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.5" />
        {/* Top pill header */}
        <rect x="57" y="28" width="32" height="7" rx="3.5" fill={`url(#${g("cobalt")})`} />
        {/* Radio option 1 (unselected) */}
        <circle cx="53" cy="48" r="5" fill="#ffffff" stroke="#99b3f8" strokeWidth="2.2" />
        <rect x="64" y="44.5" width="32" height="7" rx="3.5" fill="#c3d4ff" />
        {/* Radio option 2 (selected cobalt) */}
        <circle cx="53" cy="64" r="5.5" fill={`url(#${g("cobalt")})`} />
        <rect x="64" y="60.5" width="28" height="7" rx="3.5" fill="#9fb9ff" />
        {/* Radio option 3 */}
        <circle cx="53" cy="80" r="5" fill="#ffffff" stroke="#b6c9fb" strokeWidth="2.2" />
        <rect x="64" y="76.5" width="22" height="7" rx="3.5" fill="#d3e0ff" />
      </g>
      {/* Floating golden checkmark orb */}
      <g transform="translate(39 81)">
        <circle cx="0" cy="3.5" r="15.5" fill="#522600" opacity=".26" />
        <circle cx="0" cy="0" r="15.5" fill={`url(#${g("gold")})`} />
        <ellipse cx="-4.5" cy="-5.5" rx="5" ry="2.9" transform="rotate(-28 -4.5 -5.5)" fill="#ffffff" opacity=".50" />
        <path d="M-5.8 0.5L-1.6 4.8L6.2 -4.2" stroke="#ffffff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </g>
  );
}

function WrittenPencilArt({ g }) {
  return (
    <g>
      {/* Glossy lined sheet */}
      <g transform="rotate(-5 64 58)">
        <rect x="31" y="19" width="70" height="82" rx="19" fill={`url(#${g("side")})`} transform="translate(2.5 3.5)" />
        <rect x="29" y="17" width="70" height="82" rx="19" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.5" />
        <rect x="42" y="30" width="32" height="7.5" rx="3.75" fill={`url(#${g("cobalt")})`} />
        <rect x="42" y="45" width="44" height="7" rx="3.5" fill="#c0d2ff" />
        <rect x="42" y="59" width="40" height="7" rx="3.5" fill="#cad9ff" />
        <rect x="42" y="73" width="30" height="7" rx="3.5" fill="#d5e1ff" />
        <path d="M36 26V52" stroke="#ffffff" strokeOpacity=".65" strokeWidth="2.5" strokeLinecap="round" />
      </g>
      {/* Angled 3D golden pencil with cobalt eraser */}
      <g transform="translate(94 56) rotate(36)">
        <rect x="-8" y="-34" width="16" height="58" rx="6" fill="#0f1d5c" opacity=".20" transform="translate(2 4)" />
        {/* Eraser cap */}
        <rect x="-8" y="-36" width="16" height="14" rx="5" fill={`url(#${g("cobalt")})`} />
        {/* Silver ferrule */}
        <rect x="-8" y="-24" width="16" height="6" fill="#dbe6ff" />
        {/* Golden barrel */}
        <rect x="-8" y="-18" width="16" height="40" rx="2" fill={`url(#${g("gold")})`} />
        <path d="M-3.5 -15V19" stroke="#ffffff" strokeOpacity=".48" strokeWidth="2.5" strokeLinecap="round" />
        {/* Wood cone + graphite tip */}
        <path d="M-8 22H8L0 36Z" fill="#fde6ba" />
        <path d="M-3.2 30.5H3.2L0 36Z" fill="#2c3e75" />
      </g>
    </g>
  );
}

function MixShuffleArt({ g }) {
  return (
    <g>
      <g transform="rotate(-14 58 60)">
        <rect x="26" y="24" width="64" height="72" rx="18" fill={`url(#${g("cobalt")})`} />
        <rect x="38" y="42" width="34" height="7" rx="3.5" fill="#ffffff" opacity=".45" />
        <rect x="38" y="56" width="24" height="7" rx="3.5" fill="#ffffff" opacity=".32" />
      </g>
      <g transform="rotate(10 78 58)">
        <rect x="44" y="20" width="66" height="76" rx="19" fill={`url(#${g("side")})`} transform="translate(2 3)" />
        <rect x="43" y="18" width="66" height="76" rx="19" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.5" />
        <path
          d="M76 34L79.8 41.6L88.2 42.8L82.1 48.7L83.5 57L76 53.1L68.5 57L69.9 48.7L63.8 42.8L72.2 41.6L76 34Z"
          fill={`url(#${g("gold")})`}
        />
        <rect x="57" y="65" width="38" height="7" rx="3.5" fill="#c0d2ff" />
        <rect x="64" y="77" width="24" height="6" rx="3" fill="#d5e1ff" />
      </g>
    </g>
  );
}
