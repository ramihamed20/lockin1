import { useId } from "react";

/**
 * Glossy 3D inline SVG illustrations for Lock-in Store 0.1.7:
 * - LockCoinHeroArt: 3D stacked & tilted Lock Coin emblem for the balance hero card
 * - PurchaseSuccessArt: 3D verified palette & coin celebration for purchase result modal
 * CSP-safe (no data: URIs), crisp on Retina/iPad, balanced in Light & Dark modes.
 */
export function LockCoinHeroArt({ className = "" }) {
  const uid = useId().replace(/:/g, "");
  const g = (name) => `${uid}-${name}`;

  return (
    <svg
      className={className ? `store-3d-art ${className}` : "store-3d-art"}
      data-store-art="lock-coin-hero"
      viewBox="0 0 132 118"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={g("shadow")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#071338" stopOpacity=".48" />
          <stop offset="100%" stopColor="#071338" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("rim")} x1="20" y1="16" x2="112" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffe57f" />
          <stop offset="50%" stopColor="#e58c10" />
          <stop offset="100%" stopColor="#9e4d00" />
        </linearGradient>
        <radialGradient id={g("face")} cx="32%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#fff8c9" />
          <stop offset="38%" stopColor="#ffd24c" />
          <stop offset="82%" stopColor="#eda015" />
          <stop offset="100%" stopColor="#c46a04" />
        </radialGradient>
        <linearGradient id={g("inner")} x1="36" y1="22" x2="98" y2="86" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#d97b06" stopOpacity=".52" />
          <stop offset="100%" stopColor="#fff3b0" stopOpacity=".72" />
        </linearGradient>
        <linearGradient id={g("stackSide")} x1="14" y1="74" x2="72" y2="100" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f5a623" />
          <stop offset="55%" stopColor="#cc6f08" />
          <stop offset="100%" stopColor="#8c4300" />
        </linearGradient>
        <radialGradient id={g("stackTop")} cx="35%" cy="28%" r="75%">
          <stop offset="0%" stopColor="#fff5ba" />
          <stop offset="55%" stopColor="#ffc93c" />
          <stop offset="100%" stopColor="#e0890d" />
        </radialGradient>
        <linearGradient id={g("lock")} x1="60" y1="30" x2="90" y2="70" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#9a4b00" />
          <stop offset="100%" stopColor="#6e3100" />
        </linearGradient>
      </defs>

      {/* Soft ambient ground shadow */}
      <ellipse cx="64" cy="105" rx="48" ry="8.5" fill={`url(#${g("shadow")})`} />

      {/* Left 3D mini coin stack */}
      <g>
        {/* Bottom coin */}
        <path d="M16 86v7c0 5.8 11.6 10.5 26 10.5S68 98.8 68 93v-7H16Z" fill={`url(#${g("stackSide")})`} />
        <ellipse cx="42" cy="86" rx="26" ry="10.2" fill={`url(#${g("stackTop")})`} stroke="#fff3b0" strokeOpacity=".65" strokeWidth="1" />
        {/* Middle coin */}
        <path d="M19 75v7c0 5.5 11 10 24.5 10S68 87.5 68 82v-7H19Z" fill={`url(#${g("stackSide")})`} />
        <ellipse cx="43.5" cy="75" rx="24.5" ry="9.5" fill={`url(#${g("stackTop")})`} stroke="#fff5c0" strokeOpacity=".7" strokeWidth="1" />
        <ellipse cx="36" cy="72.5" rx="9" ry="2.8" fill="#ffffff" opacity=".36" />
      </g>

      {/* Main tilted 3D Lock Coin */}
      <g transform="rotate(-7 78 52)">
        {/* Thick 3D coin edge / extrusion */}
        <ellipse cx="83" cy="54" rx="34" ry="35" fill={`url(#${g("rim")})`} />
        <ellipse cx="77" cy="51" rx="34" ry="35" fill={`url(#${g("face")})`} stroke="#fff7ca" strokeOpacity=".82" strokeWidth="1.5" />

        {/* Recessed inner ring */}
        <ellipse cx="77" cy="51" rx="25.5" ry="26.2" stroke={`url(#${g("inner")})`} strokeWidth="2.4" fill="#f7b229" fillOpacity=".28" />

        {/* Specular gloss highlight */}
        <ellipse cx="64" cy="34" rx="11" ry="5.5" transform="rotate(-28 64 34)" fill="#ffffff" opacity=".48" />

        {/* Embossed Lock emblem */}
        <g transform="translate(77 51)">
          {/* Highlight bevel underneath */}
          <g transform="translate(0 1.4)" opacity=".55">
            <path d="M-7 -3.5V-7.5C-7 -11.4 -3.9 -14.5 0 -14.5C3.9 -14.5 7 -11.4 7 -7.5V-3.5" stroke="#fff7c2" strokeWidth="4.2" strokeLinecap="round" />
            <rect x="-11.5" y="-4" width="23" height="17.5" rx="5" fill="#fff7c2" />
          </g>
          {/* Main embossed padlock */}
          <path d="M-7 -3.5V-7.5C-7 -11.4 -3.9 -14.5 0 -14.5C3.9 -14.5 7 -11.4 7 -7.5V-3.5" stroke={`url(#${g("lock")})`} strokeWidth="4.2" strokeLinecap="round" />
          <rect x="-11.5" y="-4" width="23" height="17.5" rx="5" fill={`url(#${g("lock")})`} />
          <circle cx="0" cy="3.6" r="2.6" fill="#ffd966" />
          <path d="M0 5.4V8.8" stroke="#ffd966" strokeWidth="2.2" strokeLinecap="round" />
        </g>
      </g>

      {/* Crisp subtle sparkles */}
      <path d="M26 30L28.2 35.8L34 38L28.2 40.2L26 46L23.8 40.2L18 38L23.8 35.8Z" fill="#fff7c2" opacity=".92" />
      <path d="M118 20L119.4 23.6L123 25L119.4 26.4L118 30L116.6 26.4L113 25L116.6 23.6Z" fill="#ffffff" opacity=".82" />
    </svg>
  );
}

export function PurchaseSuccessArt({ className = "" }) {
  const uid = useId().replace(/:/g, "");
  const g = (name) => `${uid}-${name}`;

  return (
    <svg
      className={className ? `store-3d-art ${className}` : "store-3d-art"}
      data-store-art="purchase-success"
      viewBox="0 0 116 110"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#162863" stopOpacity=".24" />
          <stop offset="100%" stopColor="#162863" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={g("blue")} cx="30%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#8bb8ff" />
          <stop offset="48%" stopColor="#3568e8" />
          <stop offset="100%" stopColor="#1c41b4" />
        </radialGradient>
        <radialGradient id={g("gold")} cx="32%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#fff7c2" />
          <stop offset="45%" stopColor="#ffca3a" />
          <stop offset="100%" stopColor="#d97706" />
        </radialGradient>
        <radialGradient id={g("mint")} cx="30%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#a7f3d0" />
          <stop offset="50%" stopColor="#10b981" />
          <stop offset="100%" stopColor="#047857" />
        </radialGradient>
      </defs>

      <ellipse cx="58" cy="96" rx="34" ry="7" fill={`url(#${g("sh")})`} />

      {/* Main 3D cobalt badge */}
      <circle cx="58" cy="56" r="33" fill="#173282" opacity=".24" transform="translate(0 4)" />
      <circle cx="58" cy="53" r="33" fill={`url(#${g("blue")})`} stroke="#ffffff" strokeOpacity=".75" strokeWidth="1.6" />
      <ellipse cx="46" cy="39" rx="11" ry="5.5" transform="rotate(-28 46 39)" fill="#ffffff" opacity=".4" />
      <path d="M44 53.5L53.5 63L72 44" stroke="#ffffff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />

      {/* Floating 3D mini gold coin & emerald accent */}
      <circle cx="92" cy="34" r="10.5" fill={`url(#${g("gold")})`} stroke="#fff7c2" strokeWidth="1.2" />
      <circle cx="24" cy="72" r="7" fill={`url(#${g("mint")})`} stroke="#ffffff" strokeOpacity=".7" strokeWidth="1" />
      <path d="M26 24L28 29.2L33.2 31.2L28 33.2L26 38.4L24 33.2L18.8 31.2L24 29.2Z" fill={`url(#${g("gold")})`} />
    </svg>
  );
}
