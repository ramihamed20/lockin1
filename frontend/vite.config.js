import { pdfWorkerCompatibilityPlugin } from "./scripts/pdf-worker-compat.mjs";
import { brandMotionPlugin } from "./scripts/brand-motion.mjs";
import { cardReleasePlugin } from "./scripts/card-release.mjs";
import { writePublicKnowledge } from "./scripts/build-public-knowledge.mjs";
import { prunePublicOriginalsPlugin } from "./scripts/prune-public-originals.mjs";
import { publicKnowledgeInDevelopment } from "./scripts/public-knowledge-dev.mjs";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

function normalizeBasePath(value) {
  const basePath = String(value || "/").trim();
  if (!basePath.startsWith("/") || basePath.startsWith("//") || /[?#\\]/.test(basePath)) {
    throw new Error("VITE_BASE_PATH must be a same-origin absolute path without a query or hash.");
  }
  return basePath.endsWith("/") ? basePath : `${basePath}/`;
}

/**
 * A production PWA worker may still control localhost after switching back to
 * `vite dev`. Its precached HTML can then point at hashed chunks that the dev
 * server does not provide, which looks like a stale lazy-route deployment.
 *
 * Serve a one-shot replacement only from Vite's development server. Browser
 * update checks replace the old worker and unregister it. Existing clients
 * stay where they are: even development tooling must not turn backgrounding
 * the browser into an unsolicited navigation. Production never registers this
 * plugin and keeps the versioned Workbox worker below.
 */
function removeLegacyWorkerInDevelopment() {
  const worker = [
    "self.addEventListener('install', () => self.skipWaiting());",
    "self.addEventListener('activate', (event) => event.waitUntil((async () => {",
    "  await self.registration.unregister();",
    "})()));"
  ].join("\n");
  const legacyPaths = new Set(["/sw.js", "/service-worker.js"]);

  return {
    name: "lock-in-remove-legacy-worker-in-development",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = new URL(request.url || "/", "http://vite.local").pathname;
        if (!legacyPaths.has(pathname)) return next();
        response.statusCode = 200;
        response.setHeader("Content-Type", "application/javascript; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        response.end(worker);
      });
    }
  };
}

/**
 * Publishes the release notes beside the app as release-notes.json, from the
 * same data the app bundles. A running (older) app fetches it to explain an
 * update before the reader installs it. The file is unhashed and outside the
 * precache, so it always reflects the newest deployment.
 */
function releaseNotesFile(release) {
  const body = JSON.stringify(release);
  return {
    name: "lock-in-release-notes",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (new URL(request.url || "/", "http://vite.local").pathname !== "/release-notes.json") return next();
        response.setHeader("Content-Type", "application/json; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        response.end(body);
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "release-notes.json", source: body });
    }
  };
}

/**
 * Ships each language as its own chunk. lib/i18n.js stays the one source (tests
 * and the public-knowledge evidence read it as written); in a production build
 * this plugin replaces its catalogue literal with the route names in English
 * -- routeMetadata compares a page's English title against them in every
 * language -- and serves `virtual:lockin-locale/<locale>` as that locale's
 * catalogue merged over English, which loadLocaleMessages() imports on demand.
 */
function localeChunks(consumptionOnly = false) {
  const prefix = "virtual:lockin-locale/";
  const source = new URL("./src/lib/i18n.js", import.meta.url);
  let catalogues;
  let building = false;
  async function catalogue(locale) {
    catalogues ??= await import(source.href);
    const messages = catalogues.messageCatalog(locale);
    if (!consumptionOnly) return messages;
    return Object.fromEntries(Object.entries(messages).filter(([key]) =>
      !/^(?:wallet|store|payment|payments|invoice|refund|refunds|lockCoin|cosmetics)\./i.test(key) &&
      !/^settings\.(?:payment|billing|hint\.billing|keywords\.billing)/i.test(key) &&
      (!key.startsWith("subscription.") || ["subscription.noPlan", "subscription.title"].includes(key)) &&
      !/^(?:route|nav)\.(?:wallet|store|subscription)$/.test(key)));

  }
  return {
    name: "lock-in-locale-chunks",
    configResolved(config) {
      building = config.command === "build";
    },
    resolveId(id) {
      return id.startsWith(prefix) ? `\0${id}` : null;
    },
    async load(id) {
      if (!id.startsWith(`\0${prefix}`)) return null;
      const locale = id.slice(prefix.length + 1);
      // JSON.parse of a string literal is the quickest way for an engine to
      // read an object this size.
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(await catalogue(locale)))});`;
    },
    async transform(code, id) {
      if (!building || !id.replace(/\\/g, "/").endsWith("/src/lib/i18n.js")) return null;
      const routeSource = readFileSync(new URL("./src/lib/routeMetadata.js", import.meta.url), "utf8");
      const routeKeys = new Set(["route.notFound", ...[...routeSource.matchAll(/key: "([^"]+)"/g)].map((match) => match[1])]);
      const english = await catalogue("en");
      const routeNames = Object.fromEntries([...routeKeys].filter((key) => key in english).map((key) => [key, english[key]]));
      const literal = /const messages = \{[\s\S]*?\r?\n\};(?=\r?\n\r?\nexport function normalizeLocale)/;
      const loaded = "const loadedLocales = new Set(SUPPORTED_LOCALES);";
      if (!literal.test(code) || code.split(loaded).length !== 2) {
        this.error("lib/i18n.js no longer has the shape localeChunks rewrites; update the plugin.");
      }
      const messageImports = /^(?:import\s+\{\s*[A-Za-z]+Messages\s*\}\s+from\s+"\.\/[A-Za-z]+Messages\.js";\r?\n)+/;
      return {
        code: code
          .replace(messageImports, "")
          .replace(loaded, "const loadedLocales = new Set();")
          .replace(literal, `const messages = { en: ${JSON.stringify(routeNames)}, ar: {} };`),
        map: null
      };
    }
  };
}

export default defineConfig(async ({ mode, command }) => {
  if (command === "build") writePublicKnowledge({ check: true });
  const env = loadEnv(mode, process.cwd(), "");
  // Only `npm run build:e2e` sets this; every other build compiles in null.
  // See e2e/fixtures/catalog.js.
  const e2eCatalogMaterials = process.env.LOCKIN_E2E_CATALOG === "1"
    ? (await import("./e2e/fixtures/catalog.js")).e2eCatalogMaterials()
    : null;
  const { WHATS_NEW } = await import("./src/lib/whatsNew.js");
  const freeAppearanceBuild = env.VITE_PAYMENT_DISTRIBUTION_MODE === "consumption_only" ||
    env.VITE_STAGING_FINANCIAL_PREVIEW === "true";
  const releaseNotes = freeAppearanceBuild ? { ...WHATS_NEW, items: WHATS_NEW.items.map(item =>
    item.icon === "palette" ? { ...item, body: {
      en: "Choose any of the free themes to personalize your study space.",
      ar: "اختر أيًا من الثيمات المجانية لتخصيص مساحة الدراسة."
    }} : item
  ) } : WHATS_NEW;
  const appVersion = env.VITE_APP_VERSION || process.env.GITHUB_SHA || "local";
  // Shown in Settings so a stale deployment can be diagnosed. The package
  // version is the human release; the build time makes every production build
  // distinguishable even when a release identifier is rebuilt.
  const appSemver = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;
  const buildTime = new Date().toISOString();
  const basePath = normalizeBasePath(env.VITE_BASE_PATH || "/");
  // This value is used only by Vite's development proxy. Browser requests stay
  // same-origin at /api/v1, so session cookies are never sent by the browser to
  // this target directly.
  const djangoProxyTarget = env.VITE_DJANGO_PROXY_TARGET || "http://127.0.0.1:8000";
  const djangoOrigin = new URL(djangoProxyTarget).origin;

  // Full Motion is the single product motion mode across all supported builds.
  // Only the debug Motion Showcase route remains restricted to dev/staging.
  const motionEnabled = env.LOCKIN_MOTION_PREVIEW !== "0";
  const motionLaunch = env.LOCKIN_MOTION_LAUNCH !== "0";
  const motionRoutes = env.LOCKIN_MOTION_ROUTES !== "0";
  const motionShowcase = env.LOCKIN_MOTION_SHOWCASE === "1"
    || command === "serve"
    || (env.LOCKIN_MOTION_SHOWCASE !== "0" && /^staging-[0-9a-f]{40}$/i.test(appVersion));

  return {
  base: basePath,
  // Browser CI serves the built dist, not Vite dev. Compile the fixture entry
  // pages in E2E-only builds so they exercise the production React bundle.
  // These pages are never emitted by an ordinary production build.
  build: {
    // The offline shell's img-src policy permits same-origin files, not data URIs.
    assetsInlineLimit: file => /[\\/]study-cards[\\/].*\.svg$/.test(file) ? false : undefined,
    target: ["es2020", "safari15"],
    cssTarget: ["safari15"],
    sourcemap: false,
    rollupOptions: {
      ...(process.env.LOCKIN_E2E_CATALOG === "1" || /^staging-[0-9a-f]{40}$/i.test(appVersion) ? {
        input: {
          app: fileURLToPath(new URL("./index.html", import.meta.url)),
          ...(process.env.LOCKIN_E2E_CATALOG === "1" ? Object.fromEntries(["companion-ready", "companion-import", "profile-companion"].map(name => [
            `e2e/fixtures/${name}/index`,
            fileURLToPath(new URL(`./e2e/fixtures/${name}/index.html`, import.meta.url))
          ])) : {}),
          ...(/^staging-[0-9a-f]{40}$/i.test(appVersion) ? {
            "policy-review": fileURLToPath(new URL("./policy-review.html", import.meta.url))
          } : {})
        }
      } : {}),
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          // Rollup otherwise emits tiny shared helpers individually in release builds.
          // Keep required shell/API helpers cached together, without dropping offline code.
          if (/\/src\/lib\/(?:studioAreas|progressionEvents|progressCalendar|notificationPresentation|motionGestures|globalSearch|authz)\.js$/.test(id)) {
            return "student-shared-helpers";
          }
          if (/\/src\/api\/(?:motivation|learning|billing)\.js$/.test(id)) {
            return "student-shared-api";
          }
          // These tiny common glyphs were individual hashed network requests.
          if (/\/lucide-react\/dist\/esm\/icons\/(?:x|triangle-alert|plus|pen-line|message-circle|lock|lightbulb|send|sparkles|ellipsis|copy|circle-help|circle-alert)\.js$/.test(id)) {
            return "shared-ui-icons";
          }
          if (!id.includes("node_modules")) return undefined;
          if (/\/node_modules\/(?:react|react-dom|scheduler|react-router|react-router-dom)\//.test(id)) {
            return "react-vendor";
          }
          return undefined;
        }
      }
    }
  },
  define: {
    __LOCKIN_MOTION_PREVIEW__: JSON.stringify(motionEnabled),
    __LOCKIN_MOTION_LAUNCH__: JSON.stringify(motionLaunch),
    __LOCKIN_MOTION_ROUTES__: JSON.stringify(motionRoutes),
    __LOCKIN_MOTION6_PRODUCTION__: JSON.stringify(/^[0-9a-f]{40}$/i.test(appVersion)),
    __LOCKIN_MOTION6_STAGING__: JSON.stringify(/^staging-[0-9a-f]{40}$/i.test(appVersion)),
    __LOCKIN_MOTION_SHOWCASE__: JSON.stringify(motionShowcase),
    __LOCKIN_MOTION_LAB__: JSON.stringify(command === "serve" || /^staging-[0-9a-f]{40}$/i.test(appVersion)),
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_SEMVER__: JSON.stringify(appSemver),
    __APP_BUILD_TIME__: JSON.stringify(buildTime),
    __E2E_CATALOG_MATERIALS__: JSON.stringify(e2eCatalogMaterials)
  },
  plugins: [
    ...(freeAppearanceBuild ? [{
      name: "lock-in-free-appearance-distribution",
      enforce: "pre",
      resolveId(source) {
        if (/\/pages\/Store\.jsx$/.test(source) ||
            /\/components\/settings\/AppearanceThemesSection\.jsx$/.test(source)) {
          return fileURLToPath(new URL("./src/pages/PlayEmpty.jsx", import.meta.url));
        }
        return null;
      },
      transform(code, id) {
        if (id.endsWith("/src/lib/whatsNew.js")) {
          return code.replace(/export const WHATS_NEW = [\s\S]*?\n};/, "export const WHATS_NEW = " + JSON.stringify(releaseNotes) + ";");
        }
        return null;
      }
    }] : []),
    ...(env.VITE_PAYMENT_DISTRIBUTION_MODE === "consumption_only" ? [{
      name: "lock-in-play-exclude-financial-pages",
      enforce: "pre",
      resolveId(source) {
        if (/\/pages\/(?:Subscription|WalletPilot|Store|OperationsAdmin)\.jsx$/.test(source)) {
          return fileURLToPath(new URL("./src/pages/PlayFinancialUnavailable.jsx", import.meta.url));
        }
        if (/\/api\/billing\.js$/.test(source)) {
          return fileURLToPath(new URL("./src/api/studyAccessPlay.js", import.meta.url));
        }
        if (/\/api\/(?:adminControl|store)\.js$/.test(source)) {
          return fileURLToPath(new URL("./src/api/playUnavailable.js", import.meta.url));
        }
        if (/\/components\/settings\/(?:PaymentHistory|AppearanceThemesSection)\.jsx$/.test(source)) {
          return fileURLToPath(new URL("./src/pages/PlayEmpty.jsx", import.meta.url));
        }
        return null;
      }
    }] : []),
    pdfWorkerCompatibilityPlugin(),
    react(),
    brandMotionPlugin(),
    prunePublicOriginalsPlugin(),
    ...(env.VITE_PAYMENT_DISTRIBUTION_MODE === "consumption_only" ? [{
      name: "lock-in-play-prune-web-pages",
      writeBundle: { order: "post", sequential: true, handler({ dir }) {
        for (const name of ["about", "en", "dentistry", "medicine", "features", "help", "home", "public-site", "public-search-routes.json", "robots.txt", "sitemap.xml", "llms.txt"]) {
          rmSync(dir + "/" + name, { recursive: true, force: true });
        }
        for (const name of readdirSync(dir + "/assets")) {
          if (/^store-hero-/.test(name)) rmSync(dir + "/assets/" + name, { force: true });
        }
        // Two locally packaged font files are shared by the native UI.
        for (const name of readdirSync(dir + "/card")) {
          if (!name.endsWith(".woff2")) rmSync(dir + "/card/" + name, { recursive: true, force: true });
        }
      }}
    }] : [cardReleasePlugin()]),
    localeChunks(env.VITE_PAYMENT_DISTRIBUTION_MODE === "consumption_only"),
    releaseNotesFile(releaseNotes),
    publicKnowledgeInDevelopment(),
    ...(mode === "development" ? [removeLegacyWorkerInDevelopment()] : []),
    VitePWA({
      registerType: "prompt",
      injectRegister: null,
      strategies: "injectManifest",
      srcDir: "src",
      filename: "service-worker.js",
      includeAssets: [
        "icons/*.svg",
        "icons/lockin-light-16-v3.png",
        "icons/lockin-light-32-v3.png",
        "icons/lockin-light-180-v3.png",
        "icons/lockin-light-192-v3.png",
        "icons/lockin-light-512-v3.png",
        "icons/lockin-light-maskable-512-v3.png",
        "startup.css",
        "startup-motion-v2.js",
        "recovery-unavailable.html"
      ],
      manifest: {
        id: basePath,
        name: "Lock-in Study Workspace",
        short_name: "Lock-in",
        description: "Connected educational platform bringing study sheets, notes, Active Study, questions, review, and planning into one place.",
        lang: "en",
        theme_color: "#070b16",
        background_color: "#070b16",
        display: "standalone",
        display_override: ["standalone", "minimal-ui"],
        orientation: "any",
        start_url: basePath === "/" ? "/index.html#/" : basePath,
        scope: basePath,
        // When the platform does hand an in-scope link to the installed app --
        // Chromium desktop and Android, where link capturing exists -- reuse the
        // window that is already open instead of stacking a second one, so a
        // verification link lands in the session the reader already has.
        //
        // This is the whole of what the web platform offers here. It cannot
        // make a link open the installed app: that decision belongs to the
        // client that owns the tap (Gmail opens links in its own in-app
        // browser on both platforms), and on iOS a home-screen web app has no
        // link capturing at all. See docs/PWA_EMAIL_LINKS.md.
        launch_handler: { client_mode: "navigate-existing" },
        categories: ["education", "productivity"],
        prefer_related_applications: false,
        icons: [
          {
            src: "icons/lockin-light-192-v3.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any"
          },
          {
            src: "icons/lockin-light-512-v3.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any"
          },
          {
            src: "icons/lockin-light-maskable-512-v3.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable"
          }
        ]
      },
      injectManifest: {
        injectionPoint: "self.__WB_MANIFEST",
        // Keep the install-time precache lean (<1.5 MiB) so first-visit and
        // mobile devices download only the shell and core routes upfront.
        // Heavy PDF.js, locale, admin, and secondary route chunks are cached
        // on demand by the service worker runtime cache (and warmed by
        // warmOfflinePdfReader() when a student saves an offline PDF).
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        globPatterns: [
          "index.html",
          "manifest.webmanifest",
          "assets/*.js",
          "assets/*.css"
        ],
        globIgnores: [
          "assets/policy-review-*",
          "assets/route-community-*",
          "assets/route-subscription-*",
          "assets/auth-*",
          "assets/MyGroupControls-*",
          "assets/PracticeMark-*",
          "assets/shapeHitTesting-*",
          "assets/pdf.worker*",
          "assets/pdf-*",
          "assets/CatalogFocusWorkspace-*",
          "assets/OperationsAdmin-*",
          "assets/Admin*",
          "assets/Moderation-*",
          "assets/MotionShowcase-*",
          "assets/KnowledgeGraphAdmin-*",
          "assets/StudyPlanAdmin-*",
          "assets/PaymentsConsole-*",
          "assets/SubscriptionsConsole-*",
          "assets/jsQR-*",
          "assets/QrScannerModal-*",
          "assets/QrLoginModal-*",
          "assets/QrApprovePage-*",
          "assets/Students-*",
          "assets/Analytics-*",
          "assets/Communication-*",
          "assets/CommandCenter-*",
          "assets/ContentQualityAdmin-*",
          "assets/System-*",
          "assets/LofiScenesPanel-*",
          "assets/ActiveStudySettings-*",
          "assets/StudyPlanV3-*",
          "assets/studyPlanV3-*",
          "assets/StudyPlanEntry-*",
          "assets/LockIn*",
          "assets/lock-in-live-*",
          "assets/ar-*",
          "assets/en-*",
          "assets/Subscription-*",
          "assets/PaperWorkspace-*",
          "assets/MapEditor-*",
          "assets/KnowledgeWorkspace-*",
          "assets/StudyCompanion-*",
          "assets/study-companion-*",
          "assets/Settings-*",
          // The Store and online authentication flows require a live backend session.
          // Cache them on demand rather than downloading them on every PWA install.
          "assets/Store-*",
          "assets/storeThemeEngine-*",
          "assets/store-themes-*",
          "assets/AuthPage-*",
          "assets/authValidation-*",
          "assets/TokenActionPage-*",
          "assets/passkeys-*",
          // Shared chunks emitted by online-only account, payment, and admin
          // routes, plus optional public integrations. Keep these on-demand
          // even when Rollup emits them separately in CI.
          "assets/AccountFormErrors-*",
          "assets/QrApprovalPanel-*",
          "assets/qrLogin-*",
          "assets/QueueDetail-*",
          "assets/wallet-*",
          "assets/walletMoney-*",
          "assets/feedback-*",
          "assets/PublicInfoPage-*",
          "assets/webmcp-*",
          // The Learning Memory and personal bundle route JS is already excluded.
          "assets/learning-memory-*",
          // Secondary / online-only companion chunks (runtime-cached on first visit)
          "assets/route-workspace-*",
          "assets/study-flow-*",
          "assets/wallet-pilot-*",
          "assets/summaryFormat-*",
          "assets/Notifications-*",
          "assets/MediaControls-*",
          "assets/management-*",
          "assets/intelligence-*",
          "assets/AssessmentResult-*",
          "assets/AnalyticsPanel-*",
          "assets/ExplainEditor-*",
          "assets/SummaryEditor-*",
          "assets/AssistantDrawer-*",
          "assets/biweekly-*",
          "assets/QuizDetail-*",
          "assets/Attempt-*",
          "assets/Ranked-*",
          "assets/Achievements-*",
          "assets/Moderation-*",
          "assets/WelcomeOnboarding-*",
          "assets/PersonalBundleView-*",
          "assets/LearningMemory-*",
          "assets/ReviewSource-*",
          "assets/MaterialsDirectory-*",
          "assets/Progress-*",
          "assets/Bookmarks-*",
          "assets/Search-*",
          "assets/MyGroup-*",
          "assets/MySummariesPage-*",
          "assets/whatsNew-*",
          "assets/StarmoIntelligencePanel-*",
          "assets/summaryPdf-*",
          "assets/CompanionCharacter-*",
          "assets/focus-*",
          "assets/rescueSync-*",
          "assets/webauthn-*",
          // Operator-only control surface; the runtime caches code on demand.
          "assets/adminControl-*",
          "assets/summaryPdf-*",
          "assets/PageCoveragePanel-*",
          "assets/PublicSiteEditor-*",
          "assets/Profile-*",
          "assets/Progress-*",
          "assets/Biweekly-*",
          "assets/Ranked-*",
          "assets/MyGroup-*",
          "assets/Review-*",
          "assets/route-review-*",
          "assets/Questions-*",
          "assets/route-questions-*",
          "assets/WelcomeOnboarding-*",
          "assets/route-auth-*",
          "assets/route-settings-*",
          "assets/Wallet*",
          "assets/FreeAccessManagement-*",
          "assets/LockinCodesConsole-*",
          "assets/AIManagementAdmin-*",
          "assets/DecisionEngineAdmin-*",
          "assets/StarmoIntelligencePanel-*",
          "assets/LearningMemory-*",
          "assets/PaperSession-*",
          "assets/Materials-*",
          "assets/Attempt-*",
          "assets/RefundRequests-*",
          "assets/WorkspaceKeepAlive-*",
          "assets/catalog-focus-workspace-*",
          "assets/sheetSummaries-*",
          "assets/policyContent-*",
          "assets/workspaceSnapshot-*",
          "assets/activeStudy-*",
          "assets/SearchableDirectory-*",
          "assets/allQuestionsPrompt-*",
          "assets/CompanionCharacter-*",
          "assets/AdminAutomationHub-*",
          "assets/PersonalBundleView-*",
          "assets/PlanWizardModal-*",
          "assets/PwaUpdatePrompt-*",
          "assets/PwaLaunchScreen-*",
          "assets/updateManager-*",
          // Lazy Settings & Auth sub-panels (loaded on demand when a section opens).
          "assets/TelegramPendingSignupForm-*",
          "assets/OfflineSettings-*",
          "assets/AppearanceThemesSection-*",
          "assets/ConnectedAccountsCard-*",
          "assets/PaymentHistory-*",
          "assets/DevicePushSettings-*",
          "assets/StudyReminderSettings-*",
          "assets/AppUpdateSettings-*",
          "assets/Feedback-*",
          "assets/FeedbackInbox-*",
          "assets/SubjectRequestsInbox-*",
          "assets/PublicKnowledgeSettings-*",
          "assets/CompanionCard-*",
          "assets/PasskeyManager-*",
          "assets/SessionList-*",
          "assets/LinkDeviceCard-*",
          "assets/LearnFromOthersSettings-*",
          "assets/AccountDataExport-*",
          "assets/AddedSubjectsSettings-*",
          "assets/EmailChangeSettings-*",
          "assets/SubscriptionWalletCheckout-*",
          "assets/Finance-*",
          "assets/Quality-*",
          // Lazy optional PDF workspace drawers and export engines (cached on demand).
          "assets/DrawingPad-*",
          "assets/WorkspaceMedia-*",
          "assets/TranslationRichText-*",
          "assets/KnowledgeShelf-*",
          "assets/ReviewRecovery-*",
          "assets/AnnotationSharePanel-*",
          "assets/SheetTranslationPanel-*",
          "assets/StartRescue-*",
          "assets/MySummary-*",
          "assets/PageThumbnails-*",
          "assets/PomodoroStudy-*",
          "assets/StudyDock-*",
          "assets/CheckpointExitDialog-*",
          "assets/workspaceExport-*",
          "assets/lock-in-live-*"
        ]
      }
    })
  ],
  server: {
    host: "0.0.0.0",
    port: 5050,
    // A phone that backgrounds Vite's development WebSocket can reconnect as
    // though it has missed an HMR update. This project is frequently tested
    // through a tunnel on mobile, where that can look exactly like an app
    // reload. Keep refreshes manual by default; isolated live staging opts in.
    // Production has no HMR client.
    hmr: env.LOCKIN_STAGING_HMR === "1"
      ? { protocol: "wss", clientPort: 443, path: "/__hmr" }
      : false,
    // Codespaces serves the 5173 port over a private github.dev host.
    // Permit only this Codespace's assigned hostname, not arbitrary hosts.
    allowedHosts: [
      ".trycloudflare.com", ".ngrok-free.app", ".ngrok-free.dev", ".ngrok.app", ".ngrok.io",
      ...(env.CODESPACE_NAME ? [`${env.CODESPACE_NAME}-5173.app.github.dev`] : [])
    ],
    proxy: {
      "/api/v1": {
        target: djangoProxyTarget,
        changeOrigin: true,
        configure(proxy) {
          proxy.on("proxyReq", (proxyReq) => {
            // Django intentionally permits same-origin CSRF requests only. The
            // development proxy makes Vite requests appear same-origin upstream.
            proxyReq.setHeader("origin", djangoOrigin);
          });
        }
      }
    }
  }
  };
});
