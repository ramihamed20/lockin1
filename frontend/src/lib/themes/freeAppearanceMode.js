// These distributions deliberately expose visual preferences, not a reward economy.
export const FREE_APPEARANCE_MODE =
  import.meta.env?.VITE_PAYMENT_DISTRIBUTION_MODE === "consumption_only" ||
  import.meta.env?.VITE_STAGING_FINANCIAL_PREVIEW === "true";
