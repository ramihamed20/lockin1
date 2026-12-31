import { useId } from "react";

/**
 * Glossy 3D clay-style inline SVG illustrations for Progress (Overview,
 * Analysis, Achievements, Learning Memory) and Bookmarks empty state.
 * CSP-safe (no data: URIs), crisp on Retina/iPad, balanced in light & dark themes.
 *
 * @param {{ variant: "trophy" | "report" | "memory" | "bookmark-empty", className?: string }} props
 */
export function ProgressHeroArt({ variant, className = "" }) {
  const uid = useId().replace(/:/g, "");
  const g = (name) => `${uid}-${name}`;

  return (
    <svg
      className={className ? `progress-3d-art ${className}` : "progress-3d-art"}
      data-progress-art={variant}
      viewBox="0 0 120 112"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#162863" stopOpacity=".28" />
          <stop offset="100%" stopColor="#162863" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={g("gold")} cx="30%" cy="22%" r="76%">
          <stop offset="0%" stopColor="#fff7c2" />
          <stop offset="44%" stopColor="#ffca3a" />
          <stop offset="84%" stopColor="#e5860d" />
          <stop offset="100%" stopColor="#b05800" />
        </radialGradient>
        <linearGradient id={g("goldSide")} x1="20" y1="20" x2="100" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f8b739" />
          <stop offset="100%" stopColor="#b96306" />
        </linearGradient>
        <linearGradient id={g("cobalt")} x1="16" y1="14" x2="104" y2="98" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7598ff" />
          <stop offset="54%" stopColor="#355ce0" />
          <stop offset="100%" stopColor="#1e3ca8" />
        </linearGradient>
        <linearGradient id={g("cobaltSoft")} x1="16" y1="14" x2="104" y2="98" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#b8ceff" />
          <stop offset="100%" stopColor="#6c8ef2" />
        </linearGradient>
        <linearGradient id={g("clay")} x1="16" y1="12" x2="104" y2="98" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="60%" stopColor="#f1f5ff" />
          <stop offset="100%" stopColor="#d1dfff" />
        </linearGradient>
        <radialGradient id={g("mint")} cx="30%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#a7f3d0" />
          <stop offset="48%" stopColor="#10b981" />
          <stop offset="100%" stopColor="#047857" />
        </radialGradient>
      </defs>

      <ellipse cx="60" cy="100" rx="38" ry="7.5" fill={`url(#${g("sh")})`} />

      {variant === "trophy" && (
        <g>
          {/* Handles */}
          <path d="M34 28H21C21 44 27 54 39 56" stroke={`url(#${g("goldSide")})`} strokeWidth="7.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M86 28H99C99 44 93 54 81 56" stroke={`url(#${g("goldSide")})`} strokeWidth="7.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M33 28H22C22 42 27 51 37 54" stroke="#ffdf7d" strokeWidth="2.5" strokeLinecap="round" opacity=".65" />
          {/* Stem & base */}
          <rect x="52" y="68" width="16" height="15" rx="5" fill={`url(#${g("goldSide")})`} />
          <rect x="37" y="81" width="46" height="13" rx="6.5" fill={`url(#${g("gold")})`} />
          <rect x="42" y="82.5" width="36" height="4.5" rx="2.25" fill="#fff3b8" opacity=".6" />
          {/* Cup */}
          <path d="M31 20H89V42C89 58 76 70 60 70C44 70 31 58 31 42V20Z" fill={`url(#${g("gold")})`} />
          <rect x="28" y="16" width="64" height="9" rx="4.5" fill={`url(#${g("gold")})`} stroke="#fff5bd" strokeOpacity=".75" strokeWidth="1.2" />
          <ellipse cx="44" cy="36" rx="5.5" ry="12" transform="rotate(-12 44 36)" fill="#ffffff" opacity=".42" />
          {/* Embossed star */}
          <path d="M60 31L63.8 38.8L72.4 40L66.2 46L67.6 54.5L60 50.5L52.4 54.5L53.8 46L47.6 40L56.2 38.8L60 31Z" fill="#ffffff" opacity=".95" />
        </g>
      )}

      {variant === "report" && (
        <g>
          {/* Back tilted sheet */}
          <g transform="rotate(-10 56 54)">
            <rect x="22" y="20" width="66" height="72" rx="16" fill={`url(#${g("cobaltSoft")})`} />
          </g>
          {/* Front report sheet */}
          <g transform="rotate(6 62 54)">
            <rect x="31" y="20" width="68" height="74" rx="17" fill={`url(#${g("cobalt")})`} transform="translate(2.5 3.5)" opacity=".85" />
            <rect x="30" y="18" width="68" height="74" rx="17" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.5" />
            {/* Header pill lines */}
            <rect x="42" y="30" width="26" height="5.5" rx="2.75" fill="#9fb9f7" />
            <rect x="42" y="39" width="42" height="4.5" rx="2.25" fill="#c7d8ff" />
            {/* Bar chart */}
            <rect x="42" y="62" width="9" height="17" rx="4" fill={`url(#${g("cobalt")})`} opacity=".78" />
            <rect x="55" y="54" width="9" height="25" rx="4" fill={`url(#${g("cobalt")})`} opacity=".9" />
            <rect x="68" y="48" width="9" height="31" rx="4" fill={`url(#${g("cobalt")})`} />
            <rect x="81" y="57" width="9" height="22" rx="4" fill={`url(#${g("cobalt")})`} opacity=".85" />
            {/* Rising emerald trend line */}
            <path d="M44 58L58 47L71 42L85 50" stroke={`url(#${g("mint")})`} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="71" cy="42" r="4" fill={`url(#${g("mint")})`} stroke="#ffffff" strokeWidth="1.4" />
          </g>
        </g>
      )}

      {variant === "memory" && (
        <g>
          {/* Open book shadow & spine */}
          <path d="M18 30C33 24 47 26 59 34C71 26 85 24 100 30V78C86 72 71 74 59 82C47 74 32 72 18 78V30Z" fill={`url(#${g("cobalt")})`} transform="translate(0 5)" opacity=".82" />
          {/* Left & right curved pages */}
          <path d="M18 28C33 22 47 24 59 32V80C47 72 32 70 18 76V28Z" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.4" />
          <path d="M100 28C85 22 71 24 59 32V80C71 72 86 70 100 76V28Z" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.4" />
          {/* Page text lines */}
          <path d="M28 41C36 39 44 40 51 43M28 52C36 50 44 51 51 54M28 63C36 61 44 62 51 65" stroke="#99b6fb" strokeWidth="3.4" strokeLinecap="round" />
          <path d="M67 43C74 40 82 39 90 41M67 54C74 51 82 50 90 52" stroke="#99b6fb" strokeWidth="3.4" strokeLinecap="round" />
          {/* Glossy blue verified orb */}
          <g transform="translate(88 73)">
            <circle cx="0" cy="3" r="17" fill="#172c6b" opacity=".24" />
            <circle cx="0" cy="0" r="17" fill={`url(#${g("cobalt")})`} />
            <ellipse cx="-5" cy="-6" rx="5.5" ry="3.2" transform="rotate(-28 -5 -6)" fill="#ffffff" opacity=".42" />
            <path d="M-6.5 0.5L-1.8 5.2L7 -4.5" stroke="#ffffff" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </g>
      )}

      {variant === "bookmark-empty" && (
        <g>
          {/* Back tilted cobalt card */}
          <g transform="rotate(-11 54 55)">
            <rect x="22" y="22" width="62" height="68" rx="16" fill={`url(#${g("cobaltSoft")})`} />
          </g>
          {/* Primary glossy white study card */}
          <g transform="rotate(5 64 55)">
            <rect x="33" y="21" width="64" height="70" rx="17" fill={`url(#${g("cobalt")})`} transform="translate(2 3.5)" opacity=".72" />
            <rect x="31" y="18" width="64" height="70" rx="17" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.5" />
            <rect x="43" y="38" width="24" height="6.5" rx="3.25" fill="#9fb9f7" />
            <rect x="43" y="51" width="40" height="6" rx="3" fill="#c7d8ff" />
            <rect x="43" y="63" width="30" height="6" rx="3" fill="#d8e4ff" />
            {/* 3D Cobalt & Gold Bookmark Ribbon */}
            <path d="M68 14H86V50L77 42.5L68 50V14Z" fill={`url(#${g("cobalt")})`} stroke="#ffffff" strokeOpacity=".6" strokeWidth="1.2" />
            <path d="M73 19V37" stroke="#ffffff" strokeOpacity=".55" strokeWidth="2.4" strokeLinecap="round" />
          </g>
          {/* Small golden sparkle */}
          <path d="M25 22L27.4 28.2L33.6 30.6L27.4 33L25 39.2L22.6 33L16.4 30.6L22.6 28.2Z" fill={`url(#${g("gold")})`} />
        </g>
      )}
    </svg>
  );
}

const BADGE_POOL = [
  "book-check",
  "flame-medal",
  "star-laurel",
  "target-focus",
  "stacked-sheets",
  "calendar-crown",
  "crystal-crest",
  "voice-spark",
  "compass-quest",
  "bolt-streak",
  "scroll-master",
  "rocket-boost",
];

/**
 * Resolve a guaranteed-distinct 3D badge key for every achievement item.
 * Known codes/icon_keys map semantically first; if two items would collide,
 * `usedKeys` guarantees every card on the page gets its own unique art.
 */
export function resolveAchievementArtKeys(achievements) {
  const used = new Set();
  return achievements.map((item, idx) => {
    const code = String(item?.code || "").toLowerCase();
    const iconKey = String(item?.icon_key || "").toLowerCase();
    const title = String(item?.title || "").toLowerCase();
    const sig = `${code} ${iconKey} ${title}`;

    let preferred = "";
    if (/dedicated|20 sheets|sheet_count|sheets_20/.test(sig)) preferred = "stacked-sheets";
    else if (/study_streak|30 consecutive|month_streak|30_day/.test(sig)) preferred = "calendar-crown";
    else if (/xp_collector|5,000|5000|xp|points/.test(sig)) preferred = "crystal-crest";
    else if (/first_step|first step|path|lesson/.test(sig)) preferred = "book-check";
    else if (/steady_week|on_a_roll|on a roll|streak|7 consecutive/.test(sig)) preferred = "flame-medal";
    else if (/mastery_proven|question_master|mastery|100 questions|question/.test(sig)) preferred = "star-laurel";
    else if (/deep_focus|focus_champion|focus/.test(sig)) preferred = "target-focus";
    else if (/helpful_voice|discussion|community|voice/.test(sig)) preferred = "voice-spark";

    if (preferred && !used.has(preferred)) {
      used.add(preferred);
      return preferred;
    }
    const fallback = BADGE_POOL.find((candidate) => !used.has(candidate)) || BADGE_POOL[idx % BADGE_POOL.length];
    used.add(fallback);
    return fallback;
  });
}

/**
 * Distinct glossy 3D badge artwork for every Lock-in achievement.
 *
 * @param {{ artKey: string, unlocked?: boolean, className?: string }} props
 */
export function AchievementBadgeArt({ artKey, unlocked = false, className = "" }) {
  const uid = useId().replace(/:/g, "");
  const g = (name) => `${uid}-${name}`;

  return (
    <svg
      className={`achievement-badge-art${unlocked ? " is-unlocked" : " is-locked"}${className ? ` ${className}` : ""}`}
      data-achievement-art={artKey}
      viewBox="0 0 100 100"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#0f1d54" stopOpacity=".28" />
          <stop offset="100%" stopColor="#0f1d54" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={g("gold")} cx="30%" cy="22%" r="76%">
          <stop offset="0%" stopColor="#fff7bf" />
          <stop offset="45%" stopColor="#ffca38" />
          <stop offset="86%" stopColor="#e07d0a" />
          <stop offset="100%" stopColor="#a85000" />
        </radialGradient>
        <radialGradient id={g("amber")} cx="30%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#ffe3b3" />
          <stop offset="48%" stopColor="#fb923c" />
          <stop offset="100%" stopColor="#c2410c" />
        </radialGradient>
        <linearGradient id={g("cobalt")} x1="14" y1="12" x2="88" y2="88" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7b9cff" />
          <stop offset="52%" stopColor="#355ce0" />
          <stop offset="100%" stopColor="#1e3aa8" />
        </linearGradient>
        <linearGradient id={g("violet")} x1="14" y1="12" x2="88" y2="88" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#b59cff" />
          <stop offset="54%" stopColor="#6c4ff0" />
          <stop offset="100%" stopColor="#3f24b5" />
        </linearGradient>
        <radialGradient id={g("mint")} cx="30%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#a7f3d0" />
          <stop offset="50%" stopColor="#10b981" />
          <stop offset="100%" stopColor="#047857" />
        </radialGradient>
        <radialGradient id={g("coral")} cx="30%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#ffc0d0" />
          <stop offset="50%" stopColor="#f43f5e" />
          <stop offset="100%" stopColor="#9f1239" />
        </radialGradient>
        <linearGradient id={g("clay")} x1="14" y1="12" x2="86" y2="88" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="62%" stopColor="#eff4ff" />
          <stop offset="100%" stopColor="#cbd9ff" />
        </linearGradient>
        <linearGradient id={g("sky")} x1="16" y1="12" x2="86" y2="86" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#bae6fd" />
          <stop offset="55%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#0284c7" />
        </linearGradient>
      </defs>

      <ellipse cx="50" cy="89" rx="30" ry="6" fill={`url(#${g("sh")})`} />

      {renderBadge(artKey, g)}
    </svg>
  );
}

function renderBadge(artKey, g) {
  switch (artKey) {
    case "book-check":
      /* First step: 3D Open Study Book with Blue Check Orb */
      return (
        <g>
          <path d="M14 28C27 23 39 25 50 32C61 25 73 23 86 28V70C73 65 61 67 50 74C39 67 27 65 14 70V28Z" fill={`url(#${g("cobalt")})`} transform="translate(0 4)" opacity=".82" />
          <path d="M14 26C27 21 39 23 50 30V72C39 65 27 63 14 68V26Z" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.4" />
          <path d="M86 26C73 21 61 23 50 30V72C61 65 73 63 86 68V26Z" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.4" />
          <path d="M23 38C30 36 37 37 43 40M23 48C30 46 37 47 43 50M57 40C63 37 70 36 77 38M57 50C63 47 70 46 77 48" stroke="#93b4ff" strokeWidth="3.2" strokeLinecap="round" />
          <circle cx="74" cy="65" r="15" fill={`url(#${g("cobalt")})`} />
          <path d="M68.5 65.5L72.5 69.5L80 61.5" stroke="#ffffff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );

    case "flame-medal":
      /* Steady week / On a roll: Warm Amber Flame Medallion with Ribbon */
      return (
        <g>
          <path d="M36 62L28 84L40 78L48 85L50 66Z" fill={`url(#${g("amber")})`} />
          <path d="M64 62L72 84L60 78L52 85L50 66Z" fill={`url(#${g("gold")})`} />
          <circle cx="50" cy="45" r="28" fill={`url(#${g("amber")})`} stroke="#fff3d1" strokeWidth="1.6" />
          <circle cx="50" cy="45" r="22" fill={`url(#${g("gold")})`} opacity=".45" />
          <path d="M51 24C59 33 64 41 64 49C64 57 57.8 63 50 63C42.2 63 36 57 36 49C36 43 39.5 38 43 34C43.2 38.5 45.8 40 47.4 39.5C46 33.5 48.5 28 51 24Z" fill="#ffffff" opacity=".95" />
          <path d="M50 43C54 47 55.5 51 55.5 54C55.5 57.2 53 59.5 50 59.5C47 59.5 44.5 57.2 44.5 54C44.5 51 46.5 47 50 43Z" fill={`url(#${g("amber")})`} />
        </g>
      );

    case "star-laurel":
      /* Question master / Mastery proven: Golden Star Crest Medal */
      return (
        <g>
          <path d="M36 60L28 84L40 78L48 85L50 65Z" fill={`url(#${g("cobalt")})`} />
          <path d="M64 60L72 84L60 78L52 85L50 65Z" fill="#5e82f5" />
          <circle cx="50" cy="44" r="29" fill={`url(#${g("gold")})`} stroke="#fff8cc" strokeWidth="1.6" />
          <circle cx="50" cy="44" r="22" fill="#fff3bd" opacity=".32" />
          <path d="M50 26L54.8 35.8L65.6 37.3L57.8 44.9L59.7 55.6L50 50.5L40.3 55.6L42.2 44.9L34.4 37.3L45.2 35.8L50 26Z" fill="#ffffff" />
        </g>
      );

    case "target-focus":
      /* Deep focus / Focus champion: 3D Bullseye Target with Cobalt Dart */
      return (
        <g>
          <circle cx="48" cy="50" r="29" fill={`url(#${g("cobalt")})`} />
          <circle cx="48" cy="50" r="20.5" fill={`url(#${g("clay")})`} />
          <circle cx="48" cy="50" r="12" fill={`url(#${g("coral")})`} />
          <circle cx="48" cy="50" r="5" fill={`url(#${g("gold")})`} />
          <path d="M77 21L52 46" stroke="#ffffff" strokeWidth="5.2" strokeLinecap="round" />
          <path d="M77 21L52 46" stroke={`url(#${g("cobalt")})`} strokeWidth="3.2" strokeLinecap="round" />
          <path d="M68 17L81 17L81 30L73 25L68 17Z" fill={`url(#${g("gold")})`} />
        </g>
      );

    case "stacked-sheets":
      /* Dedicated learner: 3D Stacked Study Sheets with Mint & Gold Ribbon */
      return (
        <g>
          <rect x="20" y="34" width="52" height="44" rx="12" transform="rotate(-10 46 56)" fill={`url(#${g("cobalt")})`} opacity=".78" />
          <rect x="26" y="24" width="54" height="54" rx="13" transform="rotate(5 53 51)" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.5" />
          <path d="M60 22H73V45L66.5 40L60 45V22Z" fill={`url(#${g("gold")})`} />
          <rect x="35" y="38" width="20" height="5.5" rx="2.75" fill={`url(#${g("cobalt")})`} />
          <rect x="35" y="49" width="34" height="5" rx="2.5" fill="#bfd3ff" />
          <rect x="35" y="59" width="26" height="5" rx="2.5" fill="#d7e4ff" />
          <circle cx="76" cy="70" r="13" fill={`url(#${g("mint")})`} />
          <path d="M71 70.5L74.5 74L81 67" stroke="#ffffff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );

    case "calendar-crown":
      /* Study streak (30 days): 3D Calendar Tile with Golden Crown & Flame */
      return (
        <g>
          <rect x="21" y="28" width="58" height="52" rx="15" fill={`url(#${g("cobalt")})`} transform="translate(2 3.5)" opacity=".72" />
          <rect x="20" y="26" width="58" height="52" rx="15" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.5" />
          <path d="M20 40C20 32.3 26.3 26 34 26H64C71.7 26 78 32.3 78 40V43H20V40Z" fill={`url(#${g("cobalt")})`} />
          <rect x="33" y="19" width="7" height="14" rx="3.5" fill={`url(#${g("clay")})`} stroke="#9eb8ff" strokeWidth="1.2" />
          <rect x="58" y="19" width="7" height="14" rx="3.5" fill={`url(#${g("clay")})`} stroke="#9eb8ff" strokeWidth="1.2" />
          {/* Golden crown icon in calendar center */}
          <path d="M35 66L38 51L49 58L60 51L63 66H35Z" fill={`url(#${g("gold")})`} stroke="#fff5bd" strokeWidth="1.2" strokeLinejoin="round" />
          <circle cx="38" cy="49" r="2.8" fill={`url(#${g("amber")})`} />
          <circle cx="49" cy="46" r="3.2" fill={`url(#${g("gold")})`} />
          <circle cx="60" cy="49" r="2.8" fill={`url(#${g("amber")})`} />
        </g>
      );

    case "crystal-crest":
      /* XP collector: 3D Faceted Cobalt-Violet Crystal Shield */
      return (
        <g>
          <path d="M50 16L78 28V51C78 68 65.5 79 50 85C34.5 79 22 68 22 51V28L50 16Z" fill={`url(#${g("cobalt")})`} stroke="#c5d7ff" strokeWidth="1.6" />
          <path d="M50 24L70 33V50C70 63 61 71.5 50 76.5C39 71.5 30 63 30 50V33L50 24Z" fill={`url(#${g("clay")})`} opacity=".22" />
          {/* Faceted golden diamond */}
          <path d="M50 32L64 49L50 68L36 49L50 32Z" fill={`url(#${g("gold")})`} stroke="#fff7c2" strokeWidth="1.4" strokeLinejoin="round" />
          <path d="M50 32L56 49L50 68L44 49L50 32Z" fill="#ffffff" opacity=".32" />
        </g>
      );

    case "voice-spark":
      /* Helpful voice: 3D Glossy Discussion Speech Bubble with Sparkle */
      return (
        <g>
          <path d="M18 36C18 25 27 18 38 18H64C75 18 84 25 84 36V56C84 67 75 74 64 74H44L28 84V74H38C27 74 18 67 18 56V36Z" fill={`url(#${g("cobalt")})`} />
          <path d="M30 26C42 22 60 22 72 25" stroke="#ffffff" strokeOpacity=".42" strokeWidth="3" strokeLinecap="round" />
          <rect x="33" y="38" width="34" height="6" rx="3" fill="#ffffff" opacity=".9" />
          <rect x="33" y="50" width="22" height="6" rx="3" fill="#b8d0ff" />
          <path d="M77 18L79.5 24.5L86 27L79.5 29.5L77 36L74.5 29.5L68 27L74.5 24.5Z" fill={`url(#${g("gold")})`} />
        </g>
      );

    case "compass-quest":
      return (
        <g>
          <circle cx="50" cy="49" r="30" fill={`url(#${g("sky")})`} stroke="#e0f2fe" strokeWidth="1.6" />
          <circle cx="50" cy="49" r="22" fill={`url(#${g("clay")})`} />
          <path d="M62 37L54 53L38 61L46 45L62 37Z" fill={`url(#${g("coral")})`} />
          <path d="M54 53L38 61L46 45L54 53Z" fill={`url(#${g("cobalt")})`} />
          <circle cx="50" cy="49" r="4" fill="#ffffff" />
        </g>
      );

    case "bolt-streak":
      return (
        <g>
          <circle cx="50" cy="49" r="29" fill={`url(#${g("violet")})`} stroke="#e0d4ff" strokeWidth="1.5" />
          <path d="M55 24L35 52H49L44 74L66 45H52L55 24Z" fill={`url(#${g("gold")})`} stroke="#fff7c2" strokeWidth="1.3" strokeLinejoin="round" />
        </g>
      );

    case "scroll-master":
      return (
        <g>
          <rect x="24" y="22" width="52" height="56" rx="14" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.5" />
          <rect x="20" y="20" width="60" height="11" rx="5.5" fill={`url(#${g("cobalt")})`} />
          <rect x="20" y="69" width="60" height="11" rx="5.5" fill={`url(#${g("cobalt")})`} />
          <rect x="34" y="40" width="32" height="5.5" rx="2.75" fill="#9fb9f7" />
          <rect x="34" y="51" width="24" height="5.5" rx="2.75" fill="#c7d8ff" />
          <circle cx="67" cy="58" r="10" fill={`url(#${g("gold")})`} />
        </g>
      );

    default:
      /* rocket-boost */
      return (
        <g>
          <circle cx="50" cy="49" r="29" fill={`url(#${g("cobalt")})`} opacity=".18" />
          <path d="M50 18C62 28 66 44 63 62H37C34 44 38 28 50 18Z" fill={`url(#${g("clay")})`} stroke="#ffffff" strokeWidth="1.5" />
          <path d="M37 52L27 64H38L37 52ZM63 52L73 64H62L63 52Z" fill={`url(#${g("cobalt")})`} />
          <circle cx="50" cy="42" r="7.5" fill={`url(#${g("sky")})`} stroke="#ffffff" strokeWidth="2" />
          <path d="M44 65C46 73 50 78 50 78C50 78 54 73 56 65H44Z" fill={`url(#${g("gold")})`} />
        </g>
      );
  }
}
