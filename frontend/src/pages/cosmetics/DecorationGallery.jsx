import { useState } from "react";
import { useI18n } from "../../components/I18nProvider.jsx";
import { cssVars } from "../../lib/utils.js";
import {
  DECORATION_KINDS, DECORATION_PRESETS, initialDecorationSelection, resolveDecoration
} from "../../lib/cosmetics/decorationPresets.js";
import "./decoration-preview.css";

const names = {
  frame: ["Profile frames", "إطارات الحساب"],
  banner: ["Profile banners", "خلفيات الحساب"],
  timer: ["Timer skins", "أشكال المؤقت"]
};

function decorationStyle(item) {
  return cssVars({ "--decoration-accent": item.accent, "--decoration-base": item.base });
}

function Artwork({ item }) {
  if (item.kind === "frame") return (
    <span className="decoration-art decoration-frame-art" style={decorationStyle(item)} data-design={item.design} aria-hidden="true">
      <span>L</span>
    </span>
  );
  if (item.kind === "banner") return (
    <span className="decoration-art decoration-banner-art" data-design={item.design} style={decorationStyle(item)} aria-hidden="true" />
  );
  return (
    <span className="decoration-art decoration-timer-art" data-design={item.design} style={decorationStyle(item)} aria-hidden="true">
      <span dir="ltr">25:00</span>
    </span>
  );
}

export default function DecorationGallery() {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const [kind, setKind] = useState("frame");
  const [selection, setSelection] = useState(initialDecorationSelection);
  const frame = resolveDecoration("frame", selection.frame);
  const banner = resolveDecoration("banner", selection.banner);
  const timer = resolveDecoration("timer", selection.timer);
  const current = resolveDecoration(kind, selection[kind]);

  return (
    <section className="decoration-gallery" data-testid="decoration-gallery" aria-labelledby="decoration-title">
      <header>
        <h2 id="decoration-title">{ar ? "المقتنيات الجمالية" : "Cosmetic collection"}</h2>
        <p>{ar ? "جرّب دمج التصاميم. هذه نماذج فقط، لا تُحفظ في حسابك ولا يمكن شراؤها." : "Mix and match designs. These samples cannot be purchased or saved to your account."}</p>
      </header>
      <div className="decoration-category" role="group" aria-label={ar ? "الفئات" : "Categories"}>
        {DECORATION_KINDS.map((value) => (
          <button key={value} type="button" className="btn btn-soft" aria-pressed={kind === value} onClick={() => setKind(value)}>{names[value][ar ? 1 : 0]}</button>
        ))}
      </div>
      <div className="decoration-layout">
        <fieldset className="decoration-choices">
          <legend>{names[kind][ar ? 1 : 0]}</legend>
          <div className="decoration-grid">
            {DECORATION_PRESETS[kind].map((item) => (
              <label className="decoration-choice" key={item.id}>
                <input type="radio" name="cosmetic-decoration" value={item.id} checked={current.id === item.id}
                  onChange={() => setSelection((previous) => ({ ...previous, [kind]: item.id }))} />
                <Artwork item={item} />
                <span>{ar ? item.ar : item.en}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <section className="decoration-composition" aria-labelledby="decoration-composition-title" data-testid="decoration-composition"
          data-frame={frame.id} data-banner={banner.id} data-timer={timer.id}>
          <h3 id="decoration-composition-title">{ar ? "معاينة التخصيص" : "Combined preview"}</h3>
          <div className="decoration-profile-card">
            <Artwork item={banner} />
            <div className="decoration-profile-identity">
              <Artwork item={frame} />
              <strong>{ar ? "طالب Lock-in" : "Lock-in student"}</strong>
              <span>{ar ? "حساب نموذجي" : "Sample profile"}</span>
            </div>
          </div>
          <div className="decoration-timer-card">
            <span>{ar ? "جلسة تركيز نموذجية" : "Sample focus session"}</span>
            <Artwork item={timer} />
            <span>{ar ? "شكل المؤقت فقط" : "Timer appearance only"}</span>
          </div>
          <button type="button" className="btn btn-soft" onClick={() => setSelection(initialDecorationSelection())}>
            {ar ? "إعادة ضبط المعاينة" : "Reset preview"}
          </button>
        </section>
      </div>
    </section>
  );
}
