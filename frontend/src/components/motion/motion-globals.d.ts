declare const __LOCKIN_MOTION_PREVIEW__: boolean;
declare const __LOCKIN_MOTION_LAUNCH__: boolean;
declare const __LOCKIN_MOTION_ROUTES__: boolean;
declare const __LOCKIN_MOTION_SHOWCASE__: boolean;
declare const __LOCKIN_MOTION6_STAGING__: boolean;
declare const __LOCKIN_MOTION6_PRODUCTION__: boolean;
declare const __LOCKIN_MOTION_LAB__: boolean;

interface Navigator {
  readonly deviceMemory?: number;
}

interface Performance {
  readonly memory?: {
    readonly usedJSHeapSize?: number;
  };
}
