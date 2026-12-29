export function SuccessCheckStage({ label }) {
  return (
    <div className="auth-v2-verified-stage" role="status" aria-live="polite">
      <svg className="auth-v2-check-svg" viewBox="0 0 52 52" width="52" height="52" aria-hidden="true">
        <circle className="auth-v2-check-ring" cx="26" cy="26" r="24" fill="none" />
        <path className="auth-v2-check-path" fill="none" d="M15 27.2l7.2 7.2L37.5 19" />
      </svg>
      <p className="auth-v2-verified-label">{label}</p>
    </div>
  );
}
