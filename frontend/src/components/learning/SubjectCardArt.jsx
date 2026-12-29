import { useId } from "react";
import { subjectCardTheme } from "../../lib/subjectCards.js";

/**
 * Distinct glossy 3D-clay corner artwork for every Lock-in subject (zero
 * duplicates between Fixed/Removable Prosthodontic, General/Oral Histology,
 * Dental Anatomy/Conservative, etc.), plus Recent Mistakes and My Group.
 *
 * @param {{ material?: { slug?: string, title?: string } | null, artKey?: string, className?: string }} props
 */
export function SubjectCardArt({ material = null, artKey = "", className = "" }) {
  const uid = useId().replace(/:/g, "");
  const key = artKey || subjectCardTheme(material).key;
  const g = (name) => `${uid}-${name}`;

  return (
    <svg
      className={className ? `subject-3d-art ${className}` : "subject-3d-art"}
      viewBox="0 0 140 120"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#090e38" stopOpacity=".44" />
          <stop offset="100%" stopColor="#090e38" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("clayW")} x1="16" y1="12" x2="118" y2="112" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="56%" stopColor="#eef2ff" />
          <stop offset="100%" stopColor="#c4d0fc" />
        </linearGradient>
        <linearGradient id={g("claySide")} x1="16" y1="20" x2="118" y2="114" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#9aaaf2" />
          <stop offset="100%" stopColor="#4650b3" />
        </linearGradient>
        <linearGradient id={g("violet")} x1="16" y1="14" x2="116" y2="112" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#a78bfa" />
          <stop offset="52%" stopColor="#6345f0" />
          <stop offset="100%" stopColor="#3a20ad" />
        </linearGradient>
        <radialGradient id={g("gold")} cx="32%" cy="24%" r="74%">
          <stop offset="0%" stopColor="#fff5b8" />
          <stop offset="44%" stopColor="#ffca38" />
          <stop offset="86%" stopColor="#e67e00" />
          <stop offset="100%" stopColor="#ad4f00" />
        </radialGradient>
        <radialGradient id={g("mint")} cx="32%" cy="24%" r="74%">
          <stop offset="0%" stopColor="#a7f3d0" />
          <stop offset="48%" stopColor="#34d399" />
          <stop offset="100%" stopColor="#047857" />
        </radialGradient>
        <radialGradient id={g("coral")} cx="32%" cy="24%" r="74%">
          <stop offset="0%" stopColor="#ffbfd0" />
          <stop offset="48%" stopColor="#f43f5e" />
          <stop offset="100%" stopColor="#9f1239" />
        </radialGradient>
        <radialGradient id={g("gum")} cx="32%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#ff9ebb" />
          <stop offset="52%" stopColor="#f05688" />
          <stop offset="100%" stopColor="#b51f55" />
        </radialGradient>
        <radialGradient id={g("sky")} cx="32%" cy="24%" r="74%">
          <stop offset="0%" stopColor="#bae6fd" />
          <stop offset="48%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#0369a1" />
        </radialGradient>
        <linearGradient id={g("metal")} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f8fafc" />
          <stop offset="50%" stopColor="#cbd5e1" />
          <stop offset="100%" stopColor="#64748b" />
        </linearGradient>
      </defs>

      <ellipse cx="74" cy="108" rx="46" ry="9.5" fill={`url(#${g("sh")})`} />

      {renderArt(key, g)}
    </svg>
  );
}

function renderArt(key, g) {
  switch (key) {
    case "biochemistry":
      /* 3D Glossy Chemistry Erlenmeyer Flask with Violet Liquid & Golden Bubbles */
      return (
        <g>
          <circle cx="72" cy="15" r="5.6" fill={`url(#${g("gold")})`} />
          <circle cx="85" cy="26" r="4" fill={`url(#${g("gold")})`} />
          <circle cx="66" cy="29" r="3.2" fill={`url(#${g("gold")})`} />
          <path
            d="M56 36H88L84 55L109 94C113 100.5 108.2 108 100.4 108H43.6C35.8 108 31 100.5 35 94L60 55L56 36Z"
            fill={`url(#${g("claySide")})`}
            transform="translate(2 3)"
          />
          <path
            d="M56 36H88L84 55L109 94C113 100.5 108.2 108 100.4 108H43.6C35.8 108 31 100.5 35 94L60 55L56 36Z"
            fill={`url(#${g("clayW")})`}
            stroke="#ffffff"
            strokeWidth="1.5"
          />
          <path d="M50 73H94L106.5 93.5C109.6 98.5 106 105 100 105H44C38 105 34.4 98.5 37.5 93.5L50 73Z" fill={`url(#${g("violet")})`} />
          <ellipse cx="72" cy="73" rx="22" ry="5" fill="#c4b5fd" opacity=".78" />
          <rect x="51" y="32" width="42" height="10" rx="5" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.4" />
          <path d="M46 92L63 62" stroke="#ffffff" strokeOpacity=".72" strokeWidth="4" strokeLinecap="round" />
        </g>
      );

    case "english":
      /* 3D Glossy Speech Tablet with Embossed Golden Aa */
      return (
        <g transform="rotate(-7 72 64)">
          <path d="M24 34C24 22.95 32.95 14 44 14H102C113.05 14 122 22.95 122 34V74C122 85.05 113.05 94 102 94H64L42 108V94H44C32.95 94 24 85.05 24 74V34Z" fill="#291285" transform="translate(3 5)" />
          <path d="M24 34C24 22.95 32.95 14 44 14H102C113.05 14 122 22.95 122 34V74C122 85.05 113.05 94 102 94H64L42 108V94H44C32.95 94 24 85.05 24 74V34Z" fill={`url(#${g("violet")})`} />
          <path d="M36 22C52 17 82 17 108 21" stroke="#ffffff" strokeOpacity=".42" strokeWidth="3.2" strokeLinecap="round" />
          <text x="73" y="68" textAnchor="middle" fontSize="39" fontWeight="800" fontFamily="system-ui, sans-serif" fill="#200b6b" opacity=".32" dy="2.5">Aa</text>
          <text x="73" y="68" textAnchor="middle" fontSize="39" fontWeight="800" fontFamily="system-ui, sans-serif" fill={`url(#${g("gold")})`}>Aa</text>
        </g>
      );

    case "histology":
      /* 3D Glossy Laboratory Microscope (General / Intro Histology) */
      return (
        <g>
          {/* Base pedestal */}
          <rect x="36" y="92" width="76" height="14" rx="7" fill={`url(#${g("claySide")})`} transform="translate(2 3)" />
          <rect x="36" y="92" width="76" height="14" rx="7" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.4" />
          {/* Curved C-arm */}
          <path d="M84 36C106 38 112 68 94 94" stroke={`url(#${g("claySide")})`} strokeWidth="14" strokeLinecap="round" transform="translate(2 3)" />
          <path d="M84 36C106 38 112 68 94 94" stroke={`url(#${g("clayW")})`} strokeWidth="14" strokeLinecap="round" />
          {/* Stage plate + glowing slide */}
          <rect x="42" y="72" width="44" height="9" rx="4.5" fill={`url(#${g("violet")})`} />
          <rect x="52" y="68" width="24" height="5" rx="2.5" fill={`url(#${g("gold")})`} />
          {/* Tilted eyepiece tube + objective lens */}
          <g transform="rotate(24 70 42)">
            <rect x="58" y="14" width="22" height="46" rx="10" fill={`url(#${g("claySide")})`} transform="translate(2 3)" />
            <rect x="58" y="14" width="22" height="46" rx="10" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.4" />
            <rect x="61" y="10" width="16" height="11" rx="5" fill={`url(#${g("violet")})`} />
            <rect x="62" y="54" width="14" height="12" rx="5" fill={`url(#${g("gold")})`} />
            <path d="M64 25V46" stroke="#ffffff" strokeOpacity=".75" strokeWidth="3" strokeLinecap="round" />
          </g>
          {/* Focus wheel */}
          <circle cx="96" cy="56" r="10.5" fill={`url(#${g("gold")})`} />
          <circle cx="96" cy="56" r="4" fill="#ffffff" opacity=".7" />
        </g>
      );

    case "oral-histology":
      /* 3D Glossy Cutaway Tooth Cross-Section (Enamel + Golden Dentin + Coral Pulp) */
      return (
        <g transform="rotate(-6 74 60)">
          {/* Outer pearlescent enamel shell */}
          <path
            d="M72 24C56 10 34 19 34 40C34 54 41 62 44 76C47 89 48 104 57 105C65 106 66 80 72 80C78 80 79 106 87 105C96 104 97 89 100 76C103 62 110 54 110 40C110 19 88 10 72 24Z"
            fill={`url(#${g("claySide")})`}
            transform="translate(3 4)"
          />
          <path
            d="M72 24C56 10 34 19 34 40C34 54 41 62 44 76C47 89 48 104 57 105C65 106 66 80 72 80C78 80 79 106 87 105C96 104 97 89 100 76C103 62 110 54 110 40C110 19 88 10 72 24Z"
            fill={`url(#${g("clayW")})`}
            stroke="#ffffff"
            strokeWidth="1.6"
          />
          {/* Cutaway golden dentin layer */}
          <path
            d="M72 34C61 24 46 30 46 44C46 54 51 60 53 71C55 81 56 92 61 92C65 92 67 74 72 74C77 74 79 92 83 92C88 92 89 81 91 71C93 60 98 54 98 44C98 30 83 24 72 34Z"
            fill={`url(#${g("gold")})`}
          />
          {/* Inner coral-pink pulp chamber & root canals */}
          <path
            d="M72 44C65 39 56 43 56 51C56 58 60 63 61 73C62 81 63 87 65 87C67 87 69 68 72 68C75 68 77 87 79 87C81 87 82 81 83 73C84 63 88 58 88 51C88 43 79 39 72 44Z"
            fill={`url(#${g("coral")})`}
          />
          <ellipse cx="66" cy="49" rx="4.5" ry="2.8" transform="rotate(-24 66 49)" fill="#ffffff" opacity=".6" />
        </g>
      );

    case "anatomy":
      /* 3D Glossy Sculpted Bone + Anatomical Cross Badge */
      return (
        <g>
          <g transform="rotate(-28 72 60)">
            <rect x="28" y="49" width="88" height="22" rx="11" fill={`url(#${g("claySide")})`} transform="translate(2 4)" />
            <circle cx="30" cy="49" r="14.5" fill={`url(#${g("claySide")})`} transform="translate(2 4)" />
            <circle cx="30" cy="71" r="14.5" fill={`url(#${g("claySide")})`} transform="translate(2 4)" />
            <circle cx="114" cy="49" r="14.5" fill={`url(#${g("claySide")})`} transform="translate(2 4)" />
            <circle cx="114" cy="71" r="14.5" fill={`url(#${g("claySide")})`} transform="translate(2 4)" />

            <rect x="28" y="49" width="88" height="22" rx="11" fill={`url(#${g("clayW")})`} />
            <circle cx="30" cy="49" r="14.5" fill={`url(#${g("clayW")})`} />
            <circle cx="30" cy="71" r="14.5" fill={`url(#${g("clayW")})`} />
            <circle cx="114" cy="49" r="14.5" fill={`url(#${g("clayW")})`} />
            <circle cx="114" cy="71" r="14.5" fill={`url(#${g("clayW")})`} />
            <path d="M44 55H100" stroke="#ffffff" strokeOpacity=".8" strokeWidth="3.6" strokeLinecap="round" />
          </g>
          <circle cx="102" cy="84" r="15" fill={`url(#${g("gold")})`} />
          <path d="M102 77V91M95 84H109" stroke="#ffffff" strokeWidth="3.4" strokeLinecap="round" />
        </g>
      );

    case "dental-anatomy":
      /* 3D Glossy Sculpted Anatomical Molar Tooth with Golden Spark */
      return (
        <g transform="rotate(-7 74 60)">
          <path
            d="M72 26C56 12 34 21 34 42C34 55 41 63 44 76C47 88 47 104 57 105C65 106 66 80 72 80C78 80 79 106 87 105C97 104 97 88 100 76C103 63 110 55 110 42C110 21 88 12 72 26Z"
            fill={`url(#${g("claySide")})`}
            transform="translate(3 4)"
          />
          <path
            d="M72 26C56 12 34 21 34 42C34 55 41 63 44 76C47 88 47 104 57 105C65 106 66 80 72 80C78 80 79 106 87 105C97 104 97 88 100 76C103 63 110 55 110 42C110 21 88 12 72 26Z"
            fill={`url(#${g("clayW")})`}
            stroke="#ffffff"
            strokeWidth="1.6"
          />
          {/* Occlusal groove & cusp sheen */}
          <path d="M54 34C62 42 82 42 90 34" stroke="#93c5fd" strokeWidth="3.2" strokeLinecap="round" opacity=".65" />
          <ellipse cx="50" cy="39" rx="7" ry="12" transform="rotate(-16 50 39)" fill="#ffffff" opacity=".75" />
          {/* Golden 4-point sparkle */}
          <path d="M106 16L109 25L118 28L109 31L106 40L103 31L94 28L103 25Z" fill={`url(#${g("gold")})`} />
        </g>
      );

    case "conservative":
      /* 3D Glossy Dental Curing-Light / Handpiece + Restored Golden Filling */
      return (
        <g>
          {/* Sculpted lower crown base being restored */}
          <path
            d="M36 74C36 58 48 49 62 54C67 56 77 56 82 54C96 49 108 58 108 74C108 88 100 102 88 102C79 102 77 92 72 92C67 92 65 102 56 102C44 102 36 88 36 74Z"
            fill={`url(#${g("claySide")})`}
            transform="translate(2 4)"
          />
          <path
            d="M36 74C36 58 48 49 62 54C67 56 77 56 82 54C96 49 108 58 108 74C108 88 100 102 88 102C79 102 77 92 72 92C67 92 65 102 56 102C44 102 36 88 36 74Z"
            fill={`url(#${g("clayW")})`}
            stroke="#ffffff"
            strokeWidth="1.5"
          />
          {/* Gleaming golden restoration inlay */}
          <rect x="57" y="54" width="30" height="17" rx="8.5" fill={`url(#${g("gold")})`} />
          <ellipse cx="66" cy="59" rx="6" ry="2.6" fill="#ffffff" opacity=".55" />
          {/* Blue curing light beam cone */}
          <path d="M84 30L64 56H80L94 34Z" fill={`url(#${g("sky")})`} opacity=".42" />
          {/* 3D Dental curing wand angled from top-right */}
          <g transform="rotate(-36 96 26)">
            <rect x="74" y="18" width="46" height="15" rx="7.5" fill={`url(#${g("violet")})`} stroke="#ffffff" strokeOpacity=".5" strokeWidth="1.2" />
            <rect x="66" y="21" width="12" height="9" rx="4.5" fill={`url(#${g("sky")})`} />
          </g>
        </g>
      );

    case "fixed-prostho":
      /* 3D Glossy 3-Unit Fixed Dental Crown Bridge on Twin Abutments (التركيبات الثابتة) */
      return (
        <g>
          {/* Twin golden implant/prepared abutment posts */}
          <rect x="33" y="68" width="18" height="32" rx="7" fill={`url(#${g("gold")})`} />
          <rect x="89" y="68" width="18" height="32" rx="7" fill={`url(#${g("gold")})`} />
          {/* Metallic bridge connector bar */}
          <rect x="30" y="50" width="80" height="14" rx="7" fill={`url(#${g("violet")})`} />
          {/* 3 connected sculpted porcelain crowns (Retainer - Pontic - Retainer) */}
          <g transform="translate(0 0)">
            <rect x="24" y="34" width="30" height="40" rx="13" fill={`url(#${g("claySide")})`} transform="translate(2 3)" />
            <rect x="55" y="30" width="30" height="44" rx="13" fill={`url(#${g("claySide")})`} transform="translate(2 3)" />
            <rect x="86" y="34" width="30" height="40" rx="13" fill={`url(#${g("claySide")})`} transform="translate(2 3)" />

            <rect x="24" y="34" width="30" height="40" rx="13" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.5" />
            <rect x="55" y="30" width="30" height="44" rx="13" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.5" />
            <rect x="86" y="34" width="30" height="40" rx="13" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.5" />

            {/* Glossy crown specular dots */}
            <ellipse cx="34" cy="43" rx="4" ry="7" fill="#ffffff" opacity=".75" />
            <ellipse cx="65" cy="40" rx="4.5" ry="8" fill="#ffffff" opacity=".75" />
            <ellipse cx="96" cy="43" rx="4" ry="7" fill="#ffffff" opacity=".75" />
          </g>
        </g>
      );

    case "removable-prostho":
      /* 3D Glossy Pink Acrylic Removable Denture Arch with Pearl Teeth & Clasps (التركيبات المتحركة) */
      return (
        <g transform="rotate(-6 72 62)">
          {/* 3D horseshoe pink acrylic denture plate */}
          <path
            d="M24 88C24 44 45 24 72 24C99 24 120 44 120 88C120 96 113 100 105 97C98 94 96 86 95 76C93 58 84 50 72 50C60 50 51 58 49 76C48 86 46 94 39 97C31 100 24 96 24 88Z"
            fill="#6b1038"
            opacity=".34"
            transform="translate(2 5)"
          />
          <path
            d="M24 88C24 44 45 24 72 24C99 24 120 44 120 88C120 96 113 100 105 97C98 94 96 86 95 76C93 58 84 50 72 50C60 50 51 58 49 76C48 86 46 94 39 97C31 100 24 96 24 88Z"
            fill={`url(#${g("gum")})`}
            stroke="#ffccd9"
            strokeOpacity=".6"
            strokeWidth="1.4"
          />
          {/* Row of sculpted removable pearl-white teeth along the arch */}
          <rect x="63" y="21" width="18" height="22" rx="7" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.2" />
          <rect x="44" y="26" width="17" height="21" rx="7" transform="rotate(-18 52 36)" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.2" />
          <rect x="83" y="26" width="17" height="21" rx="7" transform="rotate(18 91 36)" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.2" />
          <rect x="29" y="42" width="16" height="20" rx="7" transform="rotate(-38 37 52)" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.2" />
          <rect x="99" y="42" width="16" height="20" rx="7" transform="rotate(38 107 52)" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.2" />
          {/* Golden removable metal clasps on both ends */}
          <path d="M26 74C18 76 18 88 28 89" stroke={`url(#${g("gold")})`} strokeWidth="5.5" strokeLinecap="round" />
          <path d="M118 74C126 76 126 88 116 89" stroke={`url(#${g("gold")})`} strokeWidth="5.5" strokeLinecap="round" />
        </g>
      );

    case "dental-material":
      /* 3D Glossy Mixing Mortar Bowl & Pestle + Resin Material Drop (Dental Material) */
      return (
        <g>
          {/* 3D Pestle angled cleanly into the bowl */}
          <g transform="rotate(28 86 38)">
            <rect x="78" y="14" width="16" height="54" rx="8" fill={`url(#${g("violet")})`} stroke="#ffffff" strokeOpacity=".45" strokeWidth="1.2" />
            <ellipse cx="83" cy="24" rx="2.8" ry="8" fill="#ffffff" opacity=".45" />
          </g>
          {/* 3D Mixing bowl */}
          <path
            d="M28 54H116C116 82 97 102 72 102C47 102 28 82 28 54Z"
            fill={`url(#${g("claySide")})`}
            transform="translate(2 4)"
          />
          <path
            d="M28 54H116C116 82 97 102 72 102C47 102 28 82 28 54Z"
            fill={`url(#${g("clayW")})`}
            stroke="#ffffff"
            strokeWidth="1.5"
          />
          {/* Rim + mixed golden dental compound */}
          <ellipse cx="72" cy="54" rx="44" ry="11" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.5" />
          <ellipse cx="72" cy="54" rx="33" ry="7" fill={`url(#${g("gold")})`} />
          <path d="M40 72C45 84 56 91 70 93" stroke="#ffffff" strokeOpacity=".65" strokeWidth="3.5" strokeLinecap="round" />
        </g>
      );

    case "physiology":
      /* 3D Glossy Sculpted Heart + Luminous Golden ECG Pulse Wave */
      return (
        <g>
          <path
            d="M72 103C72 103 24 74 24 44C24 28 37 17 51 17C60 17 68 22 72 30C76 22 84 17 93 17C107 17 120 28 120 44C120 74 72 103 72 103Z"
            fill="#660d1b"
            opacity=".38"
            transform="translate(3 5)"
          />
          <path
            d="M72 103C72 103 24 74 24 44C24 28 37 17 51 17C60 17 68 22 72 30C76 22 84 17 93 17C107 17 120 28 120 44C120 74 72 103 72 103Z"
            fill={`url(#${g("clayW")})`}
            stroke="#ffffff"
            strokeWidth="1.6"
          />
          <ellipse cx="45" cy="36" rx="9" ry="5" transform="rotate(-32 45 36)" fill="#ffffff" opacity=".72" />
          <path
            d="M34 56H53L61 38L72 74L83 45L89 56H108"
            stroke={`url(#${g("gold")})`}
            strokeWidth="6.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );

    case "microbiology":
      /* 3D Glossy Petri Dish + Sculpted Rod & Cocci Microbes */
      return (
        <g>
          <circle cx="72" cy="62" r="44" fill="#03422e" opacity=".36" transform="translate(2 5)" />
          <circle cx="72" cy="62" r="44" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="2" />
          <circle cx="72" cy="62" r="34" fill={`url(#${g("mint")})`} opacity=".36" />
          <rect x="44" y="42" width="32" height="15" rx="7.5" transform="rotate(-24 60 50)" fill={`url(#${g("violet")})`} />
          <rect x="66" y="63" width="30" height="14" rx="7" transform="rotate(20 81 70)" fill={`url(#${g("gold")})`} />
          <circle cx="51" cy="76" r="7" fill={`url(#${g("coral")})`} />
          <circle cx="89" cy="44" r="6" fill={`url(#${g("gold")})`} />
          <path d="M44 36C54 27 72 24 88 28" stroke="#ffffff" strokeOpacity=".7" strokeWidth="3.2" strokeLinecap="round" />
        </g>
      );

    case "pharmacy":
      /* 3D Glossy Two-Tone Capsule Pill + Medical Cross Orb */
      return (
        <g>
          <g transform="rotate(-36 70 58)">
            <rect x="26" y="39" width="88" height="38" rx="19" fill="#08423d" opacity=".34" transform="translate(3 5)" />
            <path d="M45 39H70V77H45C34.5 77 26 68.5 26 58C26 47.5 34.5 39 45 39Z" fill={`url(#${g("clayW")})`} />
            <path d="M70 39H95C105.5 39 114 47.5 114 58C114 68.5 105.5 77 95 77H70V39Z" fill={`url(#${g("gold")})`} />
            <path d="M40 48H100" stroke="#ffffff" strokeOpacity=".6" strokeWidth="4.2" strokeLinecap="round" />
          </g>
          <circle cx="102" cy="86" r="16" fill={`url(#${g("violet")})`} />
          <path d="M102 79V93M95 86H109" stroke="#ffffff" strokeWidth="3.6" strokeLinecap="round" />
        </g>
      );

    case "pathology":
      /* 3D Glossy Diagnostic Cell Sphere + Sculpted Golden Magnifying Lens */
      return (
        <g>
          {/* Sculpted cellular sphere */}
          <circle cx="58" cy="60" r="34" fill="#54082c" opacity=".34" transform="translate(2 5)" />
          <circle cx="58" cy="60" r="34" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.6" />
          <circle cx="54" cy="58" r="18" fill={`url(#${g("coral")})`} />
          <circle cx="51" cy="55" r="7" fill={`url(#${g("violet")})`} />
          <ellipse cx="42" cy="40" rx="8" ry="4.5" transform="rotate(-30 42 40)" fill="#ffffff" opacity=".68" />
          {/* 3D Golden Diagnostic Magnifier */}
          <g transform="translate(86 58)">
            <line x1="14" y1="15" x2="31" y2="34" stroke={`url(#${g("gold")})`} strokeWidth="10" strokeLinecap="round" />
            <circle cx="0" cy="0" r="21" fill="#ffffff" fillOpacity=".30" stroke={`url(#${g("gold")})`} strokeWidth="6.5" />
            <path d="M-10 -9A13 13 0 0 1 7 -11" stroke="#ffffff" strokeOpacity=".8" strokeWidth="2.8" strokeLinecap="round" />
          </g>
        </g>
      );

    case "embryology":
      /* 3D Luminous Translucent Blastocyst with Sculpted Inner Cell Mass */
      return (
        <g>
          <circle cx="72" cy="60" r="44" fill="#1e176e" opacity=".32" transform="translate(2 5)" />
          {/* Translucent zona pellucida outer sphere */}
          <circle cx="72" cy="60" r="43" fill="#ffffff" fillOpacity=".20" stroke="#ffffff" strokeOpacity=".78" strokeWidth="2.4" />
          {/* Sculpted 3D inner cell cluster */}
          <circle cx="56" cy="50" r="16" fill={`url(#${g("clayW")})`} />
          <circle cx="87" cy="49" r="16" fill={`url(#${g("sky")})`} />
          <circle cx="58" cy="76" r="15" fill={`url(#${g("violet")})`} />
          <circle cx="86" cy="75" r="16.5" fill={`url(#${g("gold")})`} />
          <circle cx="72" cy="62" r="11" fill={`url(#${g("coral")})`} />
          <path d="M44 33C54 24 72 22 86 26" stroke="#ffffff" strokeOpacity=".75" strokeWidth="3.2" strokeLinecap="round" />
        </g>
      );

    case "it":
      /* 3D Glossy Laptop with Violet Screen & Glowing Golden </> Code */
      return (
        <g transform="rotate(-6 74 62)">
          <rect x="24" y="22" width="96" height="64" rx="16" fill={`url(#${g("claySide")})`} transform="translate(2 4)" />
          <rect x="24" y="22" width="96" height="64" rx="16" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.6" />
          <rect x="33" y="31" width="78" height="46" rx="10" fill={`url(#${g("violet")})`} />
          <path d="M55 47L45 54L55 61M89 47L99 54L89 61M76 43L68 65" stroke={`url(#${g("gold")})`} strokeWidth="4.6" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="16" y="90" width="112" height="11" rx="5.5" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.2" />
        </g>
      );

    case "mistakes":
      /* 3D Glossy Target Rings + Violet Replay Orb (Recent Mistakes) */
      return (
        <g>
          <circle cx="76" cy="58" r="40" fill="#5e0d12" opacity=".32" transform="translate(2 4)" />
          <circle cx="76" cy="58" r="40" fill={`url(#${g("clayW")})`} />
          <circle cx="76" cy="58" r="27" fill={`url(#${g("coral")})`} />
          <circle cx="76" cy="58" r="14" fill={`url(#${g("gold")})`} />
          <ellipse cx="71" cy="52" rx="4.5" ry="2.6" transform="rotate(-28 71 52)" fill="#ffffff" opacity=".58" />
          <circle cx="38" cy="84" r="17" fill={`url(#${g("violet")})`} />
          <path d="M32 82A6.5 6.5 0 1 1 43 87" stroke="#ffffff" strokeWidth="3.3" strokeLinecap="round" />
          <path d="M29 80L32.5 84L36.5 80" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );

    case "my-group":
      /* 3D Glossy Timetable Card + Golden Student Group Orb (My Group) */
      return (
        <g>
          <g transform="rotate(-7 72 62)">
            <rect x="24" y="24" width="88" height="72" rx="19" fill="#044732" opacity=".32" transform="translate(3 5)" />
            <rect x="24" y="24" width="88" height="72" rx="19" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.5" />
            <rect x="36" y="38" width="30" height="16" rx="8" fill={`url(#${g("violet")})`} />
            <rect x="72" y="38" width="28" height="16" rx="8" fill={`url(#${g("gold")})`} />
            <rect x="36" y="62" width="64" height="10" rx="5" fill="#bfd3ff" />
            <rect x="36" y="77" width="42" height="8" rx="4" fill="#d5e2ff" />
          </g>
          <circle cx="106" cy="84" r="17" fill={`url(#${g("gold")})`} />
          <circle cx="106" cy="79" r="5" fill="#ffffff" />
          <path d="M97 91C98.5 86.5 113.5 86.5 115 91" stroke="#ffffff" strokeWidth="3.4" strokeLinecap="round" />
        </g>
      );

    default:
      /* 3D Glossy Textbook with Golden Bookmark */
      return (
        <g transform="rotate(-8 74 62)">
          <rect x="26" y="24" width="86" height="76" rx="19" fill={`url(#${g("claySide")})`} transform="translate(3 4)" />
          <rect x="26" y="24" width="86" height="76" rx="19" fill={`url(#${g("clayW")})`} stroke="#ffffff" strokeWidth="1.5" />
          <path d="M84 24H98V54L91 48L84 54V24Z" fill={`url(#${g("gold")})`} />
          <rect x="40" y="42" width="34" height="8" rx="4" fill={`url(#${g("violet")})`} />
          <rect x="40" y="58" width="54" height="8" rx="4" fill="#c7d4ff" />
          <rect x="40" y="74" width="42" height="8" rx="4" fill="#dce4ff" />
        </g>
      );
  }
}
