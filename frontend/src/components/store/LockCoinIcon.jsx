/**
 * Minimal Lock Coin emblem consistent with Lock-in visual identity.
 * Strictly non-monetary (no fiat or crypto currency symbols).
 */
export default function LockCoinIcon({ size = 18, className = "" }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={`lock-coin-icon ${className}`.trim()}
    >
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.9" fill="currentColor" fillOpacity="0.14" />
      <circle cx="12" cy="12" r="7.2" stroke="currentColor" strokeWidth="1.15" strokeOpacity="0.6" />
      <path
        d="M9.5 11.2V9.8a2.5 2.5 0 0 1 5 0v1.4M8.7 11.2h6.6a1 1 0 0 1 1 1v3.3a1 1 0 0 1-1 1H8.7a1 1 0 0 1-1-1v-3.3a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
