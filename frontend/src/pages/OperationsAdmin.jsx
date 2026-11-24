import Admin3App from "../admin3/Admin3App.jsx";

export default function OperationsAdmin({ user, operationsSession, theme, onThemeChange }) {
  return (
    <Admin3App
      user={user}
      operationsSession={operationsSession}
      theme={theme}
      onThemeChange={onThemeChange}
    />
  );
}
