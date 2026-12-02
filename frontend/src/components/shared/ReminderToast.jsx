import { Icon } from "../../lib/icons.jsx";

export function ReminderToast({ message, onDismiss, title = "Study reminder", icon = "bell" }) {
  return (
    <div className="reminder-toast" role="status" aria-live="polite">
      <span className="stat-icon"><Icon name={icon} size={16} /></span>
      <div>
        <p className="eyebrow">{title}</p>
        <strong>{message}</strong>
      </div>
      <button className="icon-btn" onClick={onDismiss} aria-label="Dismiss reminder"><Icon name="x" size={17} /></button>
    </div>
  );
}
