/**
 * Release notes shared by the in-app What's New dialog and the PWA update prompt.
 * Keep `version` aligned with package.json. A distinct `id` lets an updated
 * announcement appear once even if an earlier build already used this version.
 * Accounts created on or after `date` start with the updated experience.
 */
export const WHATS_NEW = {
  "id": "0.1.6-2026-12-14",
  "version": "0.1.6",
  "date": "2026-12-14",
  "silentUpdate": false,
  "summary": {
    "en": "A faster Lock-in. A more personal way to study, from your first page to your next exam.",
    "ar": "Lock-in أسرع. وتجربة دراسة أقرب إليك، من أول صفحة إلى امتحانك القادم."
  },
  "items": [
    {
      "icon": "calendar",
      "title": {
        "en": "Study Plan. Built around your day.",
        "ar": "Study Plan. خطة تناسب يومك."
      },
      "body": {
        "en": "Set your goal, available study time and days off. Where the new Study Plan is enabled, your tasks adapt to your progress, remaining material and exam dates.",
        "ar": "حدّد هدفك ووقت دراستك وأيام راحتك. ومع الخطة الدراسية الجديدة، حيث تتوفر، تتكيّف مهامك مع تقدّمك والمحتوى المتبقي ومواعيد امتحاناتك."
      }
    },
    {
      "icon": "brain",
      "title": {
        "en": "Lock-in Intelligence",
        "ar": "Lock-in Intelligence"
      },
      "body": {
        "en": "Your study activity, progress and review needs work together to help prioritize what to study next and keep your plan relevant, where supported.",
        "ar": "يجمع تقدّمك ونشاطك الدراسي واحتياجات المراجعة ليساعدك على ترتيب أولوياتك وتحديث خطتك الدراسية، حيث تتوفر الميزة."
      }
    },
    {
      "icon": "book-open",
      "title": {
        "en": "Your sheets. Ready sooner.",
        "ar": "شيتاتك. جاهزة بشكل أسرع."
      },
      "body": {
        "en": "Smart PDF preparation makes downloaded sheets faster to reopen and prioritizes downloads around your current material and study tasks. Keep reading offline with supported downloaded content.",
        "ar": "يفتح القارئ الشيتات المحمّلة بسرعة أكبر، ويعطي التحميل المسبق أولوية لمادتك ومهامك الدراسية. واصل القراءة دون إنترنت للمحتوى المحمّل المدعوم."
      }
    },
    {
      "icon": "layers",
      "title": {
        "en": "More room to study",
        "ar": "مساحة أكبر لدراستك"
      },
      "body": {
        "en": "An improved Focus Workspace with split-screen reading, annotation tools and refined navigation between sheets.",
        "ar": "مساحة Focus Workspace محسّنة، مع تقسيم الشاشة وكتابة الملاحظات وأدوات قراءة وتنقّل أكثر مرونة بين الشيتات."
      }
    },
    {
      "icon": "list-checks",
      "title": {
        "en": "Practice. Review. Progress.",
        "ar": "تدرّب. راجع. تقدّم."
      },
      "body": {
        "en": "Improvements to Active Study, written questions and learning progress bring your practice and review closer together, with supported question types and content.",
        "ar": "تحسينات على Active Study والأسئلة الكتابية ومتابعة التقدّم، لتصبح المراجعة والتدريب أكثر ترابطًا حسب أنواع الأسئلة والمحتوى المتاح."
      }
    },
    {
      "icon": "palette",
      "title": {
        "en": "Make Lock-in yours",
        "ar": "Lock-in بطابعك الخاص"
      },
      "body": {
        "en": "When Store is enabled, earn Lock Coin through eligible study activities and daily rewards, and redeem coins for themes. Preview and manage your themes in Appearance.",
        "ar": "عند إتاحة المتجر، اجمع Lock Coin من الأنشطة الدراسية المؤهلة والمكافآت اليومية، واستبدلها بثيمات. عاين ثيماتك وخصّص مظهر المنصة من الإعدادات."
      }
    },
    {
      "icon": "globe",
      "title": {
        "en": "Learn beyond your college",
        "ar": "تعلّم خارج حدود كليتك"
      },
      "body": {
        "en": "When Curriculum Discovery is available, explore published curricula from other colleges in your specialty and choose the ones you want to see.",
        "ar": "عند إتاحة استكشاف المناهج، اطّلع على المناهج المنشورة لكليات أخرى في تخصصك، واختر ما تريد أن يظهر ضمن موادك."
      }
    },
    {
      "icon": "activity",
      "title": {
        "en": "Faster. Smoother. More refined.",
        "ar": "أسرع. أكثر سلاسة."
      },
      "body": {
        "en": "A lighter startup, optimized server requests, refined motion and improvements across navigation, settings and notifications. Performance varies by device and connection.",
        "ar": "تحميل أخف للواجهة، وطلبات أسرع للسيرفر، وتحسينات للحركة والتنقّل والإعدادات والإشعارات. يختلف الأداء حسب جهازك واتصالك."
      }
    }
  ]
};

const STORAGE_PREFIX = "lock-in.whats-new.seen:";

export function readSeenRelease(userId, storage = safeStorage()) {
  try {
    return storage?.getItem(`${STORAGE_PREFIX}${userId}`) || "";
  } catch {
    return "";
  }
}

export function writeSeenRelease(userId, releaseId = WHATS_NEW.id, storage = safeStorage()) {
  try {
    storage?.setItem(`${STORAGE_PREFIX}${userId}`, releaseId);
  } catch { /* A blocked store only means the panel can show again. */ }
}

function safeStorage() {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * "show": open the panel. "skip": remember this version without showing it
 * (the account joined after it shipped). "none": already seen.
 */
export function whatsNewDecision({ seenId, dateJoined, release = WHATS_NEW }) {
  if (release.silentUpdate || seenId === release.id) return "none";
  const joined = Date.parse(dateJoined || "");
  const shipped = Date.parse(`${release.date}T00:00:00Z`);
  if (Number.isFinite(joined) && joined >= shipped) return "skip";
  return "show";
}

/** Items marked with an audience are shown only to that audience. */
export function releaseItemsFor(release, user) {
  const dentistry = String(user?.cohort?.program?.code || "").startsWith("dentistry-");
  return release.items.filter((item) => (import.meta.env?.VITE_PAYMENT_DISTRIBUTION_MODE !== "consumption_only" || item.icon !== "palette") && (!item.audience || (item.audience === "dentistry" && dentistry)));
}

export function whatsNewText(value, locale) {
  return value?.[locale === "ar" ? "ar" : "en"] || value?.en || "";
}

const MAX_ITEMS = 8;
const MAX_TEXT = 400;

function cleanText(value) {
  return typeof value === "string" ? value.trim().slice(0, MAX_TEXT) : "";
}

function cleanLocalized(value) {
  const en = cleanText(value?.en);
  return en ? { en, ar: cleanText(value?.ar) || en } : null;
}

/** Validates notes that came over the network; returns null if unusable. */
export function normalizeRelease(raw) {
  const id = cleanText(raw?.id);
  const version = cleanText(raw?.version);
  const summary = cleanLocalized(raw?.summary);
  if (!id || !version || !summary || !Array.isArray(raw?.items)) return null;
  const items = raw.items.slice(0, MAX_ITEMS).flatMap((item) => {
    const title = cleanLocalized(item?.title);
    const body = cleanLocalized(item?.body);
    const audience = item?.audience === "dentistry" ? "dentistry" : "";
    return title && body ? [{ icon: cleanText(item?.icon) || "sparkles", ...(audience ? { audience } : {}), title, body }] : [];
  });
  return items.length ? {
    id, version, date: cleanText(raw.date), summary, items,
    silentUpdate: raw.silentUpdate === true
  } : null;
}

/**
 * The notes of the build that is waiting to install. The running app cannot
 * know them, so it asks the server; the file is never cached or precached.
 */
export async function fetchPendingRelease(url, fetchImpl = globalThis.fetch) {
  try {
    const response = await fetchImpl(url, {
      cache: "no-store",
      credentials: "omit",
      signal: globalThis.AbortSignal?.timeout?.(5000)
    });
    if (!response.ok) return null;
    const release = normalizeRelease(await response.json());
    // Silent maintenance builds may intentionally keep the announcement id.
    return release && (release.silentUpdate || release.id !== WHATS_NEW.id) ? release : null;
  } catch {
    return null;
  }
}
