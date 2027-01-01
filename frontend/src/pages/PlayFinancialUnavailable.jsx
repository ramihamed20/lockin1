import { Navigate } from "react-router-dom";

// Closed-testing consumption-only bundle has no checkout screen implementation.
export default function PlayFinancialUnavailable() {
  return <Navigate to="/dashboard" replace />;
}
