import { useId } from "react";

/**
 * Cohesive glossy 3D inline SVG illustrations for Lock-in Subscriptions
 * (Current Subscription hero, Plan cards, Installment card, Payment Success).
 * Inline SVG avoids `data:` URIs under strict CSP, renders crisply on Retina
 * and iPad displays, and harmonizes with Lock-in's Light and Dark palettes.
 *
 * @param {{ variant: "hero-doc" | "plan-book" | "installment-doc" | "payment-success", className?: string }} props
 */
export function SubscriptionArt({ variant, className = "" }) {
  const uid = useId().replace(/:/g, "");
  const g = (name) => `${uid}-${name}`;

  const viewBox =
    variant === "plan-book"
      ? "0 0 116 96"
      : variant === "payment-success"
        ? "0 0 128 128"
        : "0 0 112 108";

  return (
    <svg
      className={className ? `subscription-3d-art ${className}` : "subscription-3d-art"}
      data-subscription-art={variant}
      viewBox={viewBox}
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      {variant === "hero-doc" && <DocumentCheckArt g={g} variant="hero" />}
      {variant === "installment-doc" && <DocumentCheckArt g={g} variant="card" />}
      {variant === "plan-book" && <OpenBookCheckArt g={g} />}
      {variant === "payment-success" && <PaymentSuccessArt g={g} />}
    </svg>
  );
}

function DocumentCheckArt({ g, variant }) {
  const hero = variant === "hero";
  return (
    <>
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={hero ? "#081442" : "#1d3a8a"} stopOpacity={hero ? ".45" : ".22"} />
          <stop offset="100%" stopColor={hero ? "#081442" : "#1d3a8a"} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("back")} x1="12" y1="16" x2="88" y2="94" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#9ec0ff" />
          <stop offset="55%" stopColor="#5b86f6" />
          <stop offset="100%" stopColor="#2c53c9" />
        </linearGradient>
        <linearGradient id={g("edge")} x1="26" y1="14" x2="94" y2="92" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#c4d9ff" />
          <stop offset="100%" stopColor="#7296f0" />
        </linearGradient>
        <linearGradient id={g("page")} x1="22" y1="10" x2="92" y2="88" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="68%" stopColor="#eef4ff" />
          <stop offset="100%" stopColor="#d3e2ff" />
        </linearGradient>
        <linearGradient id={g("line1")} x1="36" y1="28" x2="72" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4f79f0" />
          <stop offset="100%" stopColor="#2c55d0" />
        </linearGradient>
        <radialGradient id={g("badge")} cx="30%" cy="26%" r="76%">
          <stop offset="0%" stopColor="#8bb8ff" />
          <stop offset="45%" stopColor="#3568e8" />
          <stop offset="100%" stopColor="#1c41b4" />
        </radialGradient>
      </defs>

      <ellipse cx="56" cy="96" rx="38" ry="8" fill={`url(#${g("sh")})`} />

      {/* Back tilted blue sheet */}
      <g transform="rotate(-13 46 52)">
        <rect x="14" y="18" width="60" height="68" rx="15" fill={`url(#${g("back")})`} />
        <path d="M24 25C36 22 52 22 64 24" stroke="#ffffff" strokeOpacity=".42" strokeWidth="2.5" strokeLinecap="round" />
      </g>

      {/* Primary glossy 3D sheet */}
      <g transform="rotate(6 60 48)">
        <rect x="29" y="15" width="62" height="70" rx="16" fill={`url(#${g("edge")})`} />
        <rect x="26" y="12" width="62" height="70" rx="16" fill={`url(#${g("page")})`} />
        <rect x="27" y="13" width="60" height="68" rx="15" stroke="#ffffff" strokeOpacity=".92" strokeWidth="1.5" />

        <rect x="38" y="27" width="26" height="6.5" rx="3.25" fill={`url(#${g("line1")})`} />
        <rect x="38" y="40" width="38" height="6" rx="3" fill="#9fb8f5" />
        <rect x="38" y="52" width="32" height="6" rx="3" fill="#bdd0fb" />
        <rect x="38" y="64" width="22" height="5.5" rx="2.75" fill="#cddcff" />
      </g>

      {/* Floating 3D royal-blue verification badge */}
      <g transform="translate(80 73)">
        <circle cx="0" cy="3.5" r="19" fill="#0e2269" opacity=".28" />
        <circle cx="0" cy="0" r="19" fill={`url(#${g("badge")})`} stroke="#ffffff" strokeOpacity=".72" strokeWidth="1.5" />
        <ellipse cx="-6" cy="-7" rx="6" ry="3.2" transform="rotate(-26 -6 -7)" fill="#ffffff" opacity=".42" />
        <path d="M-7 0.5L-2 5.6L7.5 -5" stroke="#ffffff" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </>
  );
}

function OpenBookCheckArt({ g }) {
  return (
    <>
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#1e3a8a" stopOpacity=".24" />
          <stop offset="100%" stopColor="#1e3a8a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("cover")} x1="12" y1="22" x2="100" y2="82" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6c96ff" />
          <stop offset="55%" stopColor="#3263e6" />
          <stop offset="100%" stopColor="#1d42b0" />
        </linearGradient>
        <linearGradient id={g("leftPage")} x1="16" y1="14" x2="58" y2="74" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="72%" stopColor="#eef4ff" />
          <stop offset="100%" stopColor="#d4e3ff" />
        </linearGradient>
        <linearGradient id={g("rightPage")} x1="58" y1="14" x2="100" y2="74" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f5f8ff" />
          <stop offset="65%" stopColor="#e6efff" />
          <stop offset="100%" stopColor="#c7dbff" />
        </linearGradient>
        <radialGradient id={g("gold")} cx="32%" cy="26%" r="76%">
          <stop offset="0%" stopColor="#fff3aa" />
          <stop offset="46%" stopColor="#ffc83b" />
          <stop offset="88%" stopColor="#e5860d" />
          <stop offset="100%" stopColor="#b85a00" />
        </radialGradient>
      </defs>

      <ellipse cx="58" cy="84" rx="44" ry="8" fill={`url(#${g("sh")})`} />

      {/* 3D royal-blue book cover base */}
      <path
        d="M12 27C12 22.6 15.6 19 20 19H53C56.2 19 58 21.5 58 24C58 21.5 59.8 19 63 19H96C100.4 19 104 22.6 104 27V70C104 74.4 100.4 78 96 78H63C60.5 78 58.6 79.4 58 81C57.4 79.4 55.5 78 53 78H20C15.6 78 12 74.4 12 70V27Z"
        fill={`url(#${g("cover")})`}
      />

      {/* Left glossy page */}
      <path
        d="M17 21C17 17.7 19.7 15 23 15H49C54 15 58 18.6 58 23.6V73.5C58 70.6 54.6 69 50.5 69H23C19.7 69 17 66.3 17 63V21Z"
        fill={`url(#${g("leftPage")})`}
        stroke="#ffffff"
        strokeWidth="1.2"
      />
      {/* Right glossy page */}
      <path
        d="M99 21C99 17.7 96.3 15 93 15H67C62 15 58 18.6 58 23.6V73.5C58 70.6 61.4 69 65.5 69H93C96.3 69 99 66.3 99 63V21Z"
        fill={`url(#${g("rightPage")})`}
        stroke="#ffffff"
        strokeOpacity=".85"
        strokeWidth="1.2"
      />

      {/* Center spine crease */}
      <path d="M58 22V74" stroke="#99b6f5" strokeWidth="1.6" strokeLinecap="round" />

      {/* Crisp content lines on left page */}
      <rect x="25" y="27" width="23" height="4.8" rx="2.4" fill="#6b93f2" opacity=".82" />
      <rect x="25" y="37" width="25" height="4.5" rx="2.25" fill="#9fb9f6" />
      <rect x="25" y="47" width="21" height="4.5" rx="2.25" fill="#b8ccf9" />
      <rect x="25" y="57" width="16" height="4.2" rx="2.1" fill="#ccdbfb" />

      {/* Crisp content lines on right page */}
      <rect x="66" y="27" width="24" height="4.8" rx="2.4" fill="#7da2f5" opacity=".78" />
      <rect x="66" y="37" width="22" height="4.5" rx="2.25" fill="#a8c1f8" />
      <rect x="66" y="47" width="18" height="4.5" rx="2.25" fill="#bfd2fa" />

      {/* Floating 3D Lock-in golden verification orb */}
      <g transform="translate(88 68)">
        <circle cx="0" cy="3" r="16.5" fill="#783d00" opacity=".24" />
        <circle cx="0" cy="0" r="16.5" fill={`url(#${g("gold")})`} stroke="#ffffff" strokeOpacity=".78" strokeWidth="1.4" />
        <ellipse cx="-5" cy="-6" rx="5.2" ry="2.8" transform="rotate(-28 -5 -6)" fill="#ffffff" opacity=".52" />
        <path d="M-6 0.4L-1.6 4.8L6.5 -4.2" stroke="#ffffff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </>
  );
}

function PaymentSuccessArt({ g }) {
  return (
    <>
      <defs>
        <radialGradient id={g("sh")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#0f3d7a" stopOpacity=".28" />
          <stop offset="100%" stopColor="#0f3d7a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={g("ringOuter")} x1="18" y1="16" x2="108" y2="106" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#88b4ff" />
          <stop offset="52%" stopColor="#3568e8" />
          <stop offset="100%" stopColor="#1b3fae" />
        </linearGradient>
        <radialGradient id={g("core")} cx="32%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#a7f7d3" />
          <stop offset="44%" stopColor="#26c485" />
          <stop offset="86%" stopColor="#0d8a5b" />
          <stop offset="100%" stopColor="#076340" />
        </radialGradient>
        <radialGradient id={g("gold")} cx="32%" cy="26%" r="74%">
          <stop offset="0%" stopColor="#fff4b0" />
          <stop offset="48%" stopColor="#ffc93a" />
          <stop offset="100%" stopColor="#dd7c06" />
        </radialGradient>
        <linearGradient id={g("receipt")} x1="76" y1="68" x2="112" y2="106" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="65%" stopColor="#ebf2ff" />
          <stop offset="100%" stopColor="#c7dafd" />
        </linearGradient>
      </defs>

      {/* Soft grounded shadow */}
      <ellipse cx="64" cy="115" rx="40" ry="8.5" fill={`url(#${g("sh")})`} />

      {/* Outer glossy royal-blue 3D medallion depth */}
      <circle cx="64" cy="64" r="44" fill={`url(#${g("ringOuter")})`} />
      <circle cx="64" cy="61" r="42" fill={`url(#${g("ringOuter")})`} stroke="#ffffff" strokeOpacity=".55" strokeWidth="1.5" />

      {/* Inner glossy 3D emerald success sphere */}
      <circle cx="64" cy="61" r="34" fill={`url(#${g("core")})`} stroke="#ffffff" strokeOpacity=".78" strokeWidth="1.6" />
      <ellipse cx="51" cy="44" rx="13" ry="6.8" transform="rotate(-26 51 44)" fill="#ffffff" opacity=".4" />

      {/* Dimensional white checkmark */}
      <path
        className="checkout-success-tick"
        d="M49 62.5L59.5 73L80.5 50.5"
        stroke="#ffffff"
        strokeWidth="7.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Floating 3D Lock-in golden sparkle star (top-right) */}
      <g className="checkout-success-sparkle" transform="translate(102 26)">
        <path
          d="M0 -13L3.2 -3.2L13 0L3.2 3.2L0 13L-3.2 3.2L-13 0L-3.2 -3.2L0 -13Z"
          fill={`url(#${g("gold")})`}
        />
        <circle cx="0" cy="0" r="2.2" fill="#ffffff" opacity=".85" />
      </g>

      {/* Secondary small floating 3D golden orb (bottom-left) */}
      <g transform="translate(22 86)">
        <circle cx="0" cy="2" r="7" fill="#1b3fae" opacity=".2" />
        <circle cx="0" cy="0" r="7" fill={`url(#${g("gold")})`} stroke="#ffffff" strokeOpacity=".7" strokeWidth="1" />
        <ellipse cx="-2" cy="-2.4" rx="2.2" ry="1.3" transform="rotate(-28 -2 -2.4)" fill="#ffffff" opacity=".55" />
      </g>

      {/* Mini floating 3D verified receipt badge (bottom-right) */}
      <g transform="translate(83 75) rotate(8 14 16)">
        <rect x="2" y="2" width="26" height="30" rx="7" fill="#1b3fae" opacity=".24" />
        <rect x="0" y="0" width="26" height="30" rx="7" fill={`url(#${g("receipt")})`} stroke="#ffffff" strokeWidth="1.2" />
        <rect x="5" y="7" width="12" height="3.2" rx="1.6" fill="#3568e8" />
        <rect x="5" y="13.5" width="16" height="2.8" rx="1.4" fill="#9fb9f6" />
        <rect x="5" y="19.5" width="11" height="2.8" rx="1.4" fill="#bfd2fa" />
      </g>
    </>
  );
}
