import { useSkeletonVisibility } from "../hooks/useSkeletonVisibility.js";
import "../styles/route-study-plan.css";
import { Suspense, useEffect, useRef, useState } from "react";
import { studyPlanApi } from "../api/studyPlan.js";
import { studyPlanV3Api } from "../api/studyPlanV3.js";
import { useI18n } from "../components/I18nProvider.jsx";
import { LoadingPanel } from "../components/ui/index.jsx";
import { lazyWithRecovery } from "../lib/lazyWithRecovery.js";
import StudyPlan from "../pages/StudyPlan.jsx";

// Study Plan 3.0 is lazy-loaded strictly when the student's cohort is enabled.
const StudyPlanV3 = lazyWithRecovery(() => import("./v3/StudyPlanV3.jsx"));

/**
 * Entry router for `/study-plan`.
 * Probes Study Plan 3.0 cohort enablement first; non-pilot cohorts fall back
 * seamlessly to the v1/v2 weekly & exam planner without downloading v3 bundles.
 */
export default function StudyPlanEntry({ user }) {
  const { locale } = useI18n();
  const [state, setState] = useState({ status: "loading", v3Today: null, exams: null, examStatus: "loading" });
  const [attempt, setAttempt] = useState(0);
  const statusRef = useRef(state.status);
  statusRef.current = state.status;

  useEffect(() => {
    const refresh = () => {
      // StudyPlanV3 manages its own coalesced focus refresh once mounted.
      if (statusRef.current === "v3") return;
      if (document.visibilityState !== "hidden") setAttempt((value) => value + 1);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    async function load() {
      const [v3Result, examsResult] = await Promise.allSettled([
        studyPlanV3Api.getToday({ signal: controller.signal, user }),
        studyPlanApi.getExams({ signal: controller.signal, user })
      ]);
      if (cancelled || controller.signal.aborted) return;

      const exams = examsResult.status === "fulfilled" ? examsResult.value : null;
      const examStatus = examsResult.status === "fulfilled"
        ? "ready"
        : (examsResult.reason?.status === 403 ? "closed" : "error");

      if (v3Result.status === "fulfilled" && v3Result.value?.enabled === true) {
        setState({ status: "v3", v3Today: v3Result.value, exams: exams || [], examStatus });
        return;
      }

      // Only an explicit cohort-rollout denial should select the legacy planner.
      // Accept both the current error envelope and the older DRF detail response.
      const v3Failure = v3Result.status === "rejected" ? v3Result.reason : null;
      const denialMessage = v3Failure?.payload?.error?.message ?? v3Failure?.payload?.detail;
      const rolloutDenied = denialMessage === "Study Plan 3.0 is not enabled for your cohort yet."
        || denialMessage === "Study Plan 3.0 not enabled.";
      if (v3Failure?.status === 403 && !rolloutDenied) {
        setState({ status: "denied", v3Today: null, exams, examStatus });
        return;
      }

      if (v3Result.status === "rejected" && v3Result.reason?.status !== 403) {
        setState((previous) => previous.status === "v3"
          ? previous
          : { status: "error", v3Today: null, exams, examStatus });
        return;
      }
      setState({ status: "legacy", v3Today: null, exams, examStatus });
    }

    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [user, attempt]);

  const showSkeleton = useSkeletonVisibility(state.status === "loading");
  if (showSkeleton) {
    return <LoadingPanel />;
  }

  const examNotice = state.examStatus === "closed"
    ? "plan.examDenied"
    : state.examStatus === "error"
      ? "plan.examAccessError"
      : null;
  const retryExams = () => setAttempt((current) => current + 1);

  if (state.status === "v3" && state.v3Today) {
    return (
      <Suspense fallback={<LoadingPanel />}>
        <StudyPlanV3
          key={user?.id || "anon"}
          user={user}
          initialToday={state.v3Today}
          examPeriods={state.examStatus === "ready" ? (state.exams || []) : []}
          examNotice={examNotice}
          onRetryExams={retryExams}
        />
      </Suspense>
    );
  }

  if (state.status === "denied") {
    return (
      <section role="alert">
        <p>{locale === "ar" ? "لا تتوفر الخطة الدراسية لهذا الحساب حالياً. تحقق من اشتراكك أو سجّل الدخول مجدداً." : "Study planning is not available for this account. Check your subscription or sign in again."}</p>
        <button type="button" className="btn btn-soft" onClick={retryExams}>
          {locale === "ar" ? "حاول مرة أخرى" : "Try again"}
        </button>
      </section>
    );
  }

  if (state.status === "error") {
    return (
      <section role="alert">
        <p>{locale === "ar" ? "تعذّر تحميل الخطة الدراسية." : "Could not load your study plan."}</p>
        <button type="button" className="btn btn-soft" onClick={retryExams}>
          {locale === "ar" ? "حاول مرة أخرى" : "Try again"}
        </button>
      </section>
    );
  }

  return (
    <StudyPlan
      user={user}
      examPeriods={state.examStatus === "ready" ? state.exams : null}
      examNotice={examNotice}
      onRetryExams={retryExams}
    />
  );
}
