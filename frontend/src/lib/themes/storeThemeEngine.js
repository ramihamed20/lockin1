/**
 * Unified Lock-in Store 1.0 theme engine & account-isolated theme persistence.
 *
 * Applies WCAG-verified design tokens to :root without ever altering PDF content,
 * ink, or highlights (which stay governed by independent reader options).
 */

import { CUSTOM_APPEARANCE_CATALOG } from "./appearanceCatalog.js";

export const STORE_THEME_PRICE = 750;

export const FREE_THEME_CATALOG = [
  {
    code: "night",
    title_en: "Night",
    title_ar: "Night",
    color_scheme: "dark",
    palette: {
      background: "#080a10",
      surface: "#15171d",
      text: "#eef1f7",
      muted: "#a8b0c0",
      accent: "#f1c04f",
      onAccent: "#1b1506"
    }
  },
  {
    code: "day",
    title_en: "Day",
    title_ar: "Day",
    color_scheme: "light",
    palette: {
      background: "#f2f2f7",
      surface: "#ffffff",
      text: "#141821",
      muted: "#4b5263",
      accent: "#5b4bd6",
      onAccent: "#ffffff"
    }
  },
  {
    code: "dawn",
    title_en: "Dawn",
    title_ar: "Dawn",
    color_scheme: "light",
    palette: {
      background: "#f3f1ec",
      surface: "#fbfaf7",
      text: "#171c22",
      muted: "#4f5963",
      accent: "#1f7a78",
      onAccent: "#ffffff"
    }
  },
  {
    code: "sunset",
    title_en: "Sunset",
    title_ar: "Sunset",
    color_scheme: "light",
    palette: {
      background: "#f3ecea",
      surface: "#fcf9f8",
      text: "#1d171c",
      muted: "#5c4d57",
      accent: "#9c2f66",
      onAccent: "#ffffff"
    }
  }
];

export const STORE_THEME_CATALOG = CUSTOM_APPEARANCE_CATALOG.map(item => ({
  ...item, price_coins: STORE_THEME_PRICE
}));

export const FREE_THEME_CODES = new Set(FREE_THEME_CATALOG.map((item) => item.code));
export const STORE_THEMES_BY_CODE = Object.fromEntries(
  STORE_THEME_CATALOG.map((item) => [item.code, item])
);

export { deriveThemeCssVars, clearStoreThemeOverrides, applyStoreThemeToDocument, readAccountThemeCache, writeAccountThemeCache, clearActiveAccountThemePointer, applyBootCachedTheme } from "./storeThemeRuntime.js";
