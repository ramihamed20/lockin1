/// <reference types="vite-plugin-pwa/client" />

import "react";
import "csstype";

declare global {
  interface ImportMetaEnv {
  readonly VITE_KNOWLEDGE_ENABLED?: string;
  readonly VITE_START_RESCUE_ENABLED?: string;
    readonly BASE_URL: string;
    readonly DEV: boolean;
    readonly PROD: boolean;
    readonly VITE_API_BASE_URL?: string;
    readonly VITE_WORKSPACE_BENCHMARK?: "0" | "1";
    readonly VITE_BASE_PATH?: string;
    readonly VITE_LEGAL_ENTITY?: string;
    readonly VITE_LEGAL_ADDRESS?: string;
    readonly VITE_LEGAL_JURISDICTION?: string;
    readonly VITE_SUPPORT_EMAIL?: string;
    readonly VITE_POLICY_VERSION?: string;
    readonly VITE_OFFLINE_LEASE_PUBLIC_KEY?: string;
    readonly VITE_PAYMENT_DISTRIBUTION_MODE?: string;
    readonly VITE_STAGING_FINANCIAL_PREVIEW?: string;
    readonly VITE_WALLET_PILOT?: string;
    readonly VITE_WALLET_LIVE?: string;
    readonly VITE_COSMETICS_PREVIEW?: string;
    readonly VITE_APP_VERSION?: string;
  }

  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }

  const __APP_VERSION__: string;
  const __APP_SEMVER__: string;
  const __APP_BUILD_TIME__: string;
  /** Fixture sheets keyed by material slug; null outside `npm run build:e2e`. */
  const __E2E_CATALOG_MATERIALS__: Record<string, import("../lib/materialCatalog.js").CatalogSheet[]> | null;

  interface Window {
    pdfjsLib?: any;
    /** Read-only build identity for console diagnostics of stale deployments. */
    __LOCKIN_BUILD__?: Readonly<Record<string, string>>;
    __lockInFocusGesture?: Record<string, unknown>;
    __lockInFocusElastic?: Record<string, unknown>;
    __lockInFocusPerformance?: Record<string, unknown>;
    /** Bounded numeric phases, only in an explicitly instrumented local build. */
    __lockInPdfLoadTimings?: Array<{ pageCount: number; libraryMs: number; sourceMs: number; parseMs: number; geometryMs: number }>;
    __lockInInkDiagnostics?: Record<string, unknown>;
  }
}

declare module "react" {
  interface HTMLAttributes<T> {
    inert?: boolean | "";
    popover?: "auto" | "manual" | "hint";
  }
}

declare module "csstype" {
  interface Properties<TLength = (string & {}) | 0, TTime = string & {}> {
    [customProperty: `--${string}`]: string | number | undefined;
  }
}
