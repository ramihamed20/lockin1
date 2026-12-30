/**
 * 20 original, cohesive educational stickers for Lock-in Focus Workspace.
 *
 * Each sticker shares a crisp die-cut glossy badge language (white sticker
 * border, subtle depth, transparent background). The picker renders inline
 * SVG (zero extra network requests, 100% CSP-safe), while insertion renders
 * an optimized transparent 256x256 PNG directly through Canvas2D so stickers
 * work offline, sync with the existing backend image validation contract, and
 * export faithfully to PDF/PNG.
 */

/** @typedef {{ id: string, en: string, ar: string, bg: string, accent: string, ink: string, shape: "circle" | "rounded" | "shield" | "star" | "pill" | "hex" | "bubble" | "triangle" | "ribbon", glyph: string, badgeText?: string }} StudyStickerSpec */

/** @type {ReadonlyArray<StudyStickerSpec>} */
export const STUDY_STICKERS = Object.freeze([
  { id: "excellent", en: "Excellent", ar: "ممتاز", bg: "#fff3c4", accent: "#f59e0b", ink: "#78350f", shape: "shield", glyph: "trophy", badgeText: "A+" },
  { id: "important", en: "Important", ar: "مهم", bg: "#ffe4e6", accent: "#e11d48", ink: "#881337", shape: "circle", glyph: "exclamation" },
  { id: "remember", en: "Remember", ar: "تذكّر", bg: "#ede9fe", accent: "#7c3aed", ink: "#4c1d95", shape: "rounded", glyph: "pin" },
  { id: "revision", en: "Revision", ar: "مراجعة", bg: "#ccfbf1", accent: "#0d9488", ink: "#134e4a", shape: "circle", glyph: "refresh" },
  { id: "exam-tip", en: "Exam tip", ar: "نصيحة امتحان", bg: "#fef3c7", accent: "#d97706", ink: "#78350f", shape: "pill", glyph: "spark", badgeText: "EXAM" },
  { id: "completed", en: "Completed", ar: "مكتمل", bg: "#d1fae5", accent: "#059669", ink: "#064e3b", shape: "hex", glyph: "doubleCheck" },
  { id: "focus", en: "Focus", ar: "تركيز", bg: "#e0e7ff", accent: "#4f46e5", ink: "#312e81", shape: "circle", glyph: "focusLens" },
  { id: "question", en: "Question", ar: "سؤال", bg: "#f3e8ff", accent: "#9333ea", ink: "#581c87", shape: "bubble", glyph: "questionMark" },
  { id: "checkmark", en: "Checkmark", ar: "صح", bg: "#dcfce7", accent: "#16a34a", ink: "#14532d", shape: "circle", glyph: "check" },
  { id: "star", en: "Star", ar: "نجمة", bg: "#fef9c3", accent: "#eab308", ink: "#713f12", shape: "star", glyph: "starCore" },
  { id: "light-bulb", en: "Light bulb", ar: "فكرة", bg: "#fef08a", accent: "#ca8a04", ink: "#713f12", shape: "circle", glyph: "bulb" },
  { id: "book", en: "Book", ar: "كتاب", bg: "#dbeafe", accent: "#2563eb", ink: "#1e3a8a", shape: "rounded", glyph: "book" },
  { id: "brain", en: "Brain", ar: "عقل", bg: "#fce7f3", accent: "#db2777", ink: "#831843", shape: "circle", glyph: "brain" },
  { id: "target", en: "Target", ar: "هدف", bg: "#ffedd5", accent: "#ea580c", ink: "#7c2d12", shape: "circle", glyph: "target" },
  { id: "warning", en: "Warning", ar: "تنبيه", bg: "#fef3c7", accent: "#dc2626", ink: "#7f1d1d", shape: "triangle", glyph: "warning" },
  { id: "bookmark", en: "Bookmark", ar: "مرجع", bg: "#e0e7ff", accent: "#4338ca", ink: "#1e1b4b", shape: "ribbon", glyph: "bookmarkStar" },
  { id: "graduation", en: "Graduation", ar: "تخرّج", bg: "#e0f2fe", accent: "#0284c7", ink: "#0c4a6e", shape: "rounded", glyph: "gradCap" },
  { id: "celebration", en: "Celebration", ar: "احتفال", bg: "#fae8ff", accent: "#c026d3", ink: "#701a75", shape: "circle", glyph: "party" },
  { id: "study-progress", en: "Study progress", ar: "تقدّم الدراسة", bg: "#d1fae5", accent: "#10b981", ink: "#065f46", shape: "rounded", glyph: "chartUp" },
  { id: "motivation", en: "Motivation", ar: "تحفيز", bg: "#ffedd5", accent: "#f97316", ink: "#7c2d12", shape: "shield", glyph: "flame" }
]);

const SHAPE_PATHS = Object.freeze({
  circle: "M50 8A42 42 0 1 1 49.99 8Z",
  rounded: "M22 10H78A12 12 0 0 1 90 22V78A12 12 0 0 1 78 90H22A12 12 0 0 1 10 78V22A12 12 0 0 1 22 10Z",
  shield: "M50 8L86 20V51C86 73 70 86 50 93C30 86 14 73 14 51V20L50 8Z",
  star: "M50 6L62.5 31.5L90.5 35.6L70.2 55.4L75 83.2L50 70L25 83.2L29.8 55.4L9.5 35.6L37.5 31.5Z",
  pill: "M24 22H76A24 24 0 0 1 100 46V54A24 24 0 0 1 76 78H24A24 24 0 0 1 0 54V46A24 24 0 0 1 24 22Z",
  hex: "M50 7L87 28.5V71.5L50 93L13 71.5V28.5Z",
  bubble: "M18 14H82A10 10 0 0 1 92 24V66A10 10 0 0 1 82 76H46L26 91L28 76H18A10 10 0 0 1 8 66V24A10 10 0 0 1 18 14Z",
  triangle: "M50 9L92 86A4 4 0 0 1 88.5 92H11.5A4 4 0 0 1 8 86Z",
  ribbon: "M22 10H78A6 6 0 0 1 84 16V89L50 72L16 89V16A6 6 0 0 1 22 10Z"
});

/** Shared glyph path descriptors for both inline SVG previews and Canvas2D PNG rendering. */
function glyphParts(sticker) {
  const { glyph, accent, ink } = sticker;
  switch (glyph) {
    case "trophy":
      return [
        { d: "M34 30H66V45C66 54 59 61 50 61C41 61 34 54 34 45V30Z", fill: accent, stroke: ink, w: 3 },
        { d: "M34 35H25C25 45 29 50 35 50M66 35H75C75 45 71 50 65 50", stroke: ink, w: 3.2 },
        { d: "M50 61V72M39 74H61", stroke: ink, w: 4 }
      ];
    case "exclamation":
      return [
        { d: "M50 26V56", stroke: accent, w: 10 },
        { d: "M50 71V73", stroke: accent, w: 10 }
      ];
    case "pin":
      return [
        { d: "M36 26H64L59 46L68 55H32L41 46L36 26Z", fill: accent, stroke: ink, w: 3 },
        { d: "M50 55V77", stroke: ink, w: 4.5 }
      ];
    case "refresh":
      return [
        { d: "M72 47A22 22 0 1 1 65 32", stroke: accent, w: 6.5 },
        { d: "M67 21L69 36L54 35", stroke: accent, w: 5.5 }
      ];
    case "spark":
      return [
        { d: "M24 38L27 45L34 48L27 51L24 58L21 51L14 48L21 45Z", fill: accent, stroke: ink, w: 1.8 }
      ];
    case "doubleCheck":
      return [
        { d: "M27 52L41 66L72 34", stroke: accent, w: 7 },
        { d: "M42 66L50 73L78 44", stroke: ink, w: 4 }
      ];
    case "focusLens":
      return [
        { d: "M50 24A26 26 0 1 1 49.99 24Z", stroke: accent, w: 5 },
        { d: "M50 36A14 14 0 1 1 49.99 36Z", fill: accent, stroke: ink, w: 2.5 },
        { d: "M50 17V25M50 75V83M17 50H25M75 50H83", stroke: ink, w: 3.5 }
      ];
    case "questionMark":
      return [
        { d: "M38 35C38 26 44 22 51 22C58 22 63 26 63 32C63 39 55 41 51 46V52", stroke: accent, w: 7.5 },
        { d: "M51 64V65.5", stroke: accent, w: 8.5 }
      ];
    case "check":
      return [
        { d: "M29 51L44 66L73 35", stroke: accent, w: 9 }
      ];
    case "starCore":
      return [
        { d: "M50 24L57 40L74 42L61 54L64 71L50 62L36 71L39 54L26 42L43 40Z", fill: accent, stroke: ink, w: 2.4 }
      ];
    case "bulb":
      return [
        { d: "M50 21C38 21 30 30 30 41C30 49 35 55 40 60V66H60V60C65 55 70 49 70 41C70 30 62 21 50 21Z", fill: accent, stroke: ink, w: 3 },
        { d: "M42 73H58M45 79H55", stroke: ink, w: 4 },
        { d: "M45 46L50 38L55 46", stroke: "#ffffff", w: 3 }
      ];
    case "book":
      return [
        { d: "M22 30C32 27 43 29 50 35C57 29 68 27 78 30V72C68 69 57 71 50 76C43 71 32 69 22 72V30Z", fill: accent, stroke: ink, w: 3 },
        { d: "M50 35V75", stroke: "#ffffff", w: 3 },
        { d: "M29 43H43M29 53H42M57 43H71M58 53H71", stroke: "#ffffff", w: 2.6 }
      ];
    case "brain":
      return [
        { d: "M49 27C37 25 27 33 27 44C24 49 26 58 32 62C33 70 41 75 49 73Z", fill: accent, stroke: ink, w: 2.8 },
        { d: "M51 27C63 25 73 33 73 44C76 49 74 58 68 62C67 70 59 75 51 73Z", fill: accent, stroke: ink, w: 2.8 },
        { d: "M35 42C39 40 42 43 44 46M65 42C61 40 58 43 56 46M36 56C40 54 44 56 45 59M64 56C60 54 56 56 55 59", stroke: "#ffffff", w: 2.6 }
      ];
    case "target":
      return [
        { d: "M50 22A28 28 0 1 1 49.99 22Z", stroke: accent, w: 5.5 },
        { d: "M50 34A16 16 0 1 1 49.99 34Z", stroke: accent, w: 5 },
        { d: "M50 44A6 6 0 1 1 49.99 44Z", fill: ink, stroke: ink, w: 2 }
      ];
    case "warning":
      return [
        { d: "M50 34V61", stroke: accent, w: 8 },
        { d: "M50 74V75.5", stroke: accent, w: 8.5 }
      ];
    case "bookmarkStar":
      return [
        { d: "M50 24L55.5 36L69 37.8L59 47L61.5 60L50 53.5L38.5 60L41 47L31 37.8L44.5 36Z", fill: accent, stroke: ink, w: 2.4 }
      ];
    case "gradCap":
      return [
        { d: "M18 45L50 29L82 45L50 61L18 45Z", fill: accent, stroke: ink, w: 3 },
        { d: "M31 52V66C31 71 40 75 50 75C60 75 69 71 69 66V52", fill: accent, stroke: ink, w: 3 },
        { d: "M77 48V67", stroke: ink, w: 3.5 }
      ];
    case "party":
      return [
        { d: "M27 74L41 34L67 60L27 74Z", fill: accent, stroke: ink, w: 3 },
        { d: "M56 26L61 31M72 34L66 40M75 51H68M47 21V28", stroke: accent, w: 4 }
      ];
    case "chartUp":
      return [
        { d: "M26 73V56M42 73V45M58 73V36M74 73V26", stroke: accent, w: 8 },
        { d: "M24 44L44 33L58 37L75 21M65 21H75V31", stroke: ink, w: 3.5 }
      ];
    case "flame":
      return [
        { d: "M52 20C59 32 72 41 72 56C72 70 62 79 50 79C37 79 28 69 28 57C28 46 35 38 41 33C40 41 44 45 48 45C46 36 47 27 52 20Z", fill: accent, stroke: ink, w: 3 },
        { d: "M51 50C55 56 59 60 59 66C59 71 55 75 50 75C45 75 42 71 42 66C42 60 47 56 51 50Z", fill: "#fef08a" }
      ];
    default:
      return [];
  }
}

/** @type {Map<string, string>} */
const renderedPngCache = new Map();

/**
 * Renders one educational sticker onto a transparent 256x256 PNG data URL.
 * Pure Canvas2D Path2D drawing guarantees zero CSP blocks and crisp output.
 *
 * @param {StudyStickerSpec} sticker
 * @returns {string}
 */
export function renderStickerPng(sticker) {
  const cached = renderedPngCache.get(sticker.id);
  if (cached) return cached;

  const size = 256;
  const scale = size / 100;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.scale(scale, scale);

  const outlinePath = new window.Path2D(SHAPE_PATHS[sticker.shape] || SHAPE_PATHS.circle);

  // Subtle drop shadow + white die-cut sticker border.
  ctx.save();
  ctx.shadowColor = "rgba(15, 23, 42, 0.22)";
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 3;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 9;
  ctx.stroke(outlinePath);
  ctx.restore();

  // Fill glossy sticker body.
  ctx.fillStyle = sticker.bg;
  ctx.fill(outlinePath);

  // Soft top highlight sheen inside the sticker silhouette.
  ctx.save();
  ctx.clip(outlinePath);
  const sheen = ctx.createLinearGradient(0, 6, 0, 56);
  sheen.addColorStop(0, "rgba(255,255,255,0.68)");
  sheen.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 100, 56);
  ctx.restore();

  // Crisp colored inner rim.
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = sticker.accent;
  ctx.lineWidth = 2.6;
  ctx.stroke(outlinePath);

  // Draw cohesive vector icon parts.
  for (const part of glyphParts(sticker)) {
    const path = new window.Path2D(part.d);
    if (part.fill) {
      ctx.fillStyle = part.fill;
      ctx.fill(path);
    }
    if (part.stroke) {
      ctx.strokeStyle = part.stroke;
      ctx.lineWidth = part.w || 3;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke(path);
    }
  }

  // Optional short crisp caption inside Exam Tip / Excellent badges.
  if (sticker.badgeText) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = sticker.ink;
    if (sticker.id === "exam-tip") {
      ctx.font = "900 18px system-ui, -apple-system, sans-serif";
      ctx.fillText(sticker.badgeText, 61, 50, 56);
    } else if (sticker.id === "excellent") {
      ctx.font = "900 15px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = "#ffffff";
      ctx.fillText(sticker.badgeText, 50, 44, 28);
    }
  }

  ctx.restore();
  const dataUrl = canvas.toDataURL("image/png");
  renderedPngCache.set(sticker.id, dataUrl);
  return dataUrl;
}

function StickerPreviewSvg({ sticker }) {
  const parts = glyphParts(sticker);
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <path
        d={SHAPE_PATHS[sticker.shape] || SHAPE_PATHS.circle}
        fill={sticker.bg}
        stroke={sticker.accent}
        strokeWidth="3.2"
        strokeLinejoin="round"
      />
      {parts.map((part, index) => (
        <path
          key={index}
          d={part.d}
          fill={part.fill || "none"}
          stroke={part.stroke || "none"}
          strokeWidth={part.w || 3}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      {sticker.badgeText && (
        <text
          x={sticker.id === "exam-tip" ? 61 : 50}
          y={sticker.id === "exam-tip" ? 55 : 49}
          textAnchor="middle"
          fill={sticker.id === "excellent" ? "#ffffff" : sticker.ink}
          fontWeight="900"
          fontSize={sticker.id === "exam-tip" ? 17 : 14}
          fontFamily="system-ui, -apple-system, sans-serif"
        >
          {sticker.badgeText}
        </text>
      )}
    </svg>
  );
}

export function StudyStickers({ insert, t }) {
  const isArabic = typeof document !== "undefined" && document.documentElement.lang === "ar";
  return (
    <details className="study-stickers" data-study-stickers="">
      <summary>
        <span>{t("focus.stickers")}</span>
        <small className="study-stickers__count" dir="ltr">{STUDY_STICKERS.length}</small>
      </summary>
      <div className="study-stickers__grid" role="group" aria-label={t("focus.stickers")}>
        {STUDY_STICKERS.map((sticker) => {
          const label = isArabic ? sticker.ar : sticker.en;
          return (
            <button
              key={sticker.id}
              type="button"
              className="study-stickers__item"
              data-sticker-id={sticker.id}
              aria-label={label}
              title={label}
              onClick={() => {
                const png = renderStickerPng(sticker);
                if (png) insert(png);
              }}
            >
              <StickerPreviewSvg sticker={sticker} />
              <span className="study-stickers__label">{label}</span>
            </button>
          );
        })}
      </div>
    </details>
  );
}
