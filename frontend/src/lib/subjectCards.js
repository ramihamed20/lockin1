/**
 * Vibrant 3D-clay subject card themes for every Lock-in subject across
 * Human Medicine and Dentistry (Tripoli, Benghazi, Zawiya, all years/batches).
 *
 * Each subject maps to a distinct saturated 2-stop gradient, top-start specular
 * glow, ambient colored shadow, and matching 3D illustration key.
 */

/**
 * @typedef {{
 *   key: string;
 *   start: string;
 *   end: string;
 *   glow: string;
 *   shadow: string;
 * }} SubjectCardTheme
 */

/** @type {Array<[RegExp, SubjectCardTheme]>} */
const SUBJECT_THEMES = [
  [
    /oral[- ]?histo/,
    {
      key: "oral-histology",
      start: "#ec4467",
      end: "#b31942",
      glow: "rgb(255 150 176 / 0.32)",
      shadow: "rgb(179 25 66 / 0.52)",
    },
  ],
  [
    /histo/,
    {
      key: "histology",
      start: "#df3691",
      end: "#9c1561",
      glow: "rgb(255 148 206 / 0.32)",
      shadow: "rgb(156 21 97 / 0.52)",
    },
  ],
  [
    /dental[- ]?anatom/,
    {
      key: "dental-anatomy",
      start: "#0ea5e9",
      end: "#0369a1",
      glow: "rgb(125 211 252 / 0.34)",
      shadow: "rgb(3 105 161 / 0.52)",
    },
  ],
  [
    /dental[- ]?materials?/,
    {
      key: "dental-material",
      start: "#e8941c",
      end: "#b5620a",
      glow: "rgb(255 214 128 / 0.34)",
      shadow: "rgb(181 98 10 / 0.52)",
    },
  ],
  [
    /embryo/,
    {
      key: "embryology",
      start: "#6366f1",
      end: "#3730a3",
      glow: "rgb(165 180 252 / 0.34)",
      shadow: "rgb(55 48 163 / 0.52)",
    },
  ],
  [
    /anatom/,
    {
      key: "anatomy",
      start: "#3b7bff",
      end: "#1d4ed8",
      glow: "rgb(134 197 255 / 0.34)",
      shadow: "rgb(29 78 216 / 0.54)",
    },
  ],
  [
    /physio/,
    {
      key: "physiology",
      start: "#e6463b",
      end: "#b21f20",
      glow: "rgb(255 160 148 / 0.32)",
      shadow: "rgb(178 31 32 / 0.52)",
    },
  ],
  [
    /biochem|chemistry/,
    {
      key: "biochemistry",
      start: "#7c4dff",
      end: "#4b22c7",
      glow: "rgb(188 164 255 / 0.34)",
      shadow: "rgb(75 34 199 / 0.54)",
    },
  ],
  [
    /micro/,
    {
      key: "microbiology",
      start: "#10b981",
      end: "#047857",
      glow: "rgb(110 231 183 / 0.32)",
      shadow: "rgb(4 120 87 / 0.52)",
    },
  ],
  [
    /pharm/,
    {
      key: "pharmacy",
      start: "#14b8a6",
      end: "#0f766e",
      glow: "rgb(153 246 228 / 0.32)",
      shadow: "rgb(15 118 110 / 0.52)",
    },
  ],
  [
    /patho/,
    {
      key: "pathology",
      start: "#c82368",
      end: "#850f43",
      glow: "rgb(251 146 190 / 0.30)",
      shadow: "rgb(133 15 67 / 0.52)",
    },
  ],
  [
    /conserv/,
    {
      key: "conservative",
      start: "#4f6df5",
      end: "#2d42b8",
      glow: "rgb(165 186 255 / 0.34)",
      shadow: "rgb(45 66 184 / 0.52)",
    },
  ],
  [
    /fixed/,
    {
      key: "fixed-prostho",
      start: "#f07428",
      end: "#bf460b",
      glow: "rgb(253 186 116 / 0.34)",
      shadow: "rgb(191 70 11 / 0.52)",
    },
  ],
  [
    /remov|prostho/,
    {
      key: "removable-prostho",
      start: "#8b5cf6",
      end: "#5b21b6",
      glow: "rgb(196 181 253 / 0.34)",
      shadow: "rgb(91 33 182 / 0.52)",
    },
  ],
  [
    /english/,
    {
      key: "english",
      start: "#e04632",
      end: "#b32318",
      glow: "rgb(255 158 140 / 0.32)",
      shadow: "rgb(179 35 24 / 0.52)",
    },
  ],
  [
    /(?:^|[-\s_])it(?:$|[-\s_])|comput/,
    {
      key: "it",
      start: "#2563eb",
      end: "#1e3a8a",
      glow: "rgb(147 197 253 / 0.32)",
      shadow: "rgb(30 58 138 / 0.54)",
    },
  ],
  [
    /dental|tooth|oral/,
    {
      key: "dental-anatomy",
      start: "#0ea5e9",
      end: "#0369a1",
      glow: "rgb(125 211 252 / 0.34)",
      shadow: "rgb(3 105 161 / 0.52)",
    },
  ],
];

/** @type {SubjectCardTheme} */
const DEFAULT_THEME = {
  key: "default",
  start: "#5558ec",
  end: "#312eb0",
  glow: "rgb(165 180 252 / 0.32)",
  shadow: "rgb(49 46 176 / 0.52)",
};

/**
 * Resolve the vibrant 3D card theme for any Lock-in subject.
 * @param {{ slug?: string, title?: string } | null | undefined} material
 * @returns {SubjectCardTheme}
 */
export function subjectCardTheme(material) {
  const name = `${material?.slug || ""} ${material?.title || ""}`.toLowerCase();
  const match = SUBJECT_THEMES.find(([pattern]) => pattern.test(name));
  return match ? match[1] : DEFAULT_THEME;
}

/**
 * CSS custom property map for styling a colorful 3D subject card.
 * @param {{ slug?: string, title?: string } | null | undefined} material
 * @returns {import("react").CSSProperties & Record<`--${string}`, string>}
 */
export function subjectCardStyle(material) {
  const theme = subjectCardTheme(material);
  return {
    "--sc-start": theme.start,
    "--sc-end": theme.end,
    "--sc-glow": theme.glow,
    "--sc-shadow": theme.shadow,
  };
}
