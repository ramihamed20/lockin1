import { useState } from "react";
import { BookOpen, Headphones, Moon, Shield, Sparkles, Star } from "lucide-react";
import { useI18n } from "../../components/I18nProvider.jsx";
import { UserAvatar } from "../../components/shared/UserAvatar.jsx";
import { cssVars } from "../../lib/utils.js";
import { EXTRA_KINDS, EXTRA_PRESETS, initialExtraSelection, resolveExtra } from "../../lib/cosmetics/extraPresets.js";
import "./extra-cosmetics.css";

const stills = {
  boy: new URL("../../assets/study-companion/boy.webp", import.meta.url).href,
  girl: new URL("../../assets/study-companion/girl.webp", import.meta.url).href
};
const labels = {
  avatar: ["Avatars", "الصور الشخصية"], companion: ["Companions", "الشخصيات"],
  accessory: ["Accessories", "الإكسسوارات"], icon: ["Icon concepts", "تصاميم الأيقونات"],
  effect: ["Effects", "التأثيرات"], scene: ["Study scenes", "بيئات المذاكرة"]
};
const glyphs = { star: Star, moon: Moon, book: BookOpen, headphones: Headphones, shield: Shield, sparkle: Sparkles };
function style(item) {
  return cssVars({ "--extra-accent": item.accent, "--extra-base": item.base });
}
function Artwork({ item }) {
  const Glyph = item.kind === "accessory" ? glyphs[item.id] : null;
  return <span className="extra-art" data-kind={item.kind} style={style(item)} aria-hidden="true">
    {item.kind === "avatar" && <UserAvatar avatar={{ default_id: item.id }} />}
    {item.kind === "companion" && <img src={stills[item.id]} alt="" loading="lazy" decoding="async" />}
    {Glyph && <Glyph size={32} />}
    {item.kind === "icon" && <svg viewBox="0 0 64 64" width="48" height="48" fill="none">
      <path d="M23 15C8 23 8 41 23 49M41 15C56 23 56 41 41 49" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
      <circle cx="32" cy="32" r="7" fill="currentColor" />
    </svg>}
    {item.kind === "effect" && <Sparkles size={28} />}
    {item.kind === "scene" && <svg viewBox="0 0 160 85" width="100%" fill="none">
      <rect x="18" y="7" width="124" height="52" rx="6" fill="currentColor" opacity=".12" />
      <circle cx="119" cy="21" r="10" fill="currentColor" opacity=".8" />
      <path d="M20 56 55 28 78 48 96 35 140 56" stroke="currentColor" strokeWidth="2" opacity=".7" />
      <path d="M12 68H148M27 68V82M133 68V82" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <rect x="61" y="49" width="38" height="15" rx="3" fill="currentColor" opacity=".75" />
    </svg>}
  </span>;
}
export default function ExtraCosmeticsGallery() {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const [kind, setKind] = useState("avatar");
  const [selection, setSelection] = useState(initialExtraSelection);
  const [replay, setReplay] = useState(0);
  const current = resolveExtra(kind, selection[kind]);
  const avatar = resolveExtra("avatar", selection.avatar);
  const companion = resolveExtra("companion", selection.companion);
  const accessory = resolveExtra("accessory", selection.accessory);
  const icon = resolveExtra("icon", selection.icon);
  const effect = resolveExtra("effect", selection.effect);
  const scene = resolveExtra("scene", selection.scene);
  return <section className="decoration-gallery" data-testid="extra-cosmetics" aria-labelledby="extra-title">
    <header>
      <h2 id="extra-title">{ar ? "مختبر التصاميم" : "Design collection"}</h2>
      <p>{ar ? "نماذج للمعاينة فقط. الصور والشخصيات الأصلية موجودة مسبقًا؛ الإكسسوارات تظهر بجانب الشخصية." : "Preview only. Original avatars and characters already exist; accessories appear beside the character."}</p>
    </header>
    <div className="decoration-category" role="group" aria-label={ar ? "فئات التصاميم" : "Design categories"}>
      {EXTRA_KINDS.map((value) => <button type="button" key={value} className="btn btn-soft" aria-pressed={kind === value} onClick={() => setKind(value)}>{labels[value][ar ? 1 : 0]}</button>)}
    </div>
    <div className="decoration-layout">
      <fieldset className="decoration-choices">
        <legend>{labels[kind][ar ? 1 : 0]}</legend>
        <div className="decoration-grid">
          {EXTRA_PRESETS[kind].map((item) => <label key={item.id} className="decoration-choice">
            <input type="radio" name="extra-cosmetic" value={item.id} checked={current.id === item.id}
              onChange={() => { setSelection((previous) => ({ ...previous, [kind]: item.id })); setReplay(0); }} />
            <Artwork item={item} /><span>{ar ? item.ar : item.en}</span>
          </label>)}
        </div>
      </fieldset>
      <section className="decoration-composition" data-testid="extra-composition" aria-labelledby="extra-preview-title"
        data-avatar={avatar.id} data-companion={companion.id} data-accessory={accessory.id} data-icon={icon.id} data-effect={effect.id} data-scene={scene.id}>
        <h3 id="extra-preview-title">{ar ? "معاينة مجمعة" : "Combined preview"}</h3>
        <div className="extra-profile"><Artwork item={avatar} /><strong>{ar ? "طالب Lock-in" : "Lock-in student"}</strong><Artwork item={icon} /></div>
        <div className="extra-scene" style={style(scene)}>
          <Artwork item={scene} />
          <div className="extra-companion"><Artwork item={companion} /><Artwork item={accessory} /></div>
          <strong>{ar ? "بيئة مذاكرة نموذجية" : "Sample study scene"}</strong>
        </div>
        <div className="extra-effect-preview" data-effect={effect.id}>
          <span key={replay + ":" + effect.id} className={replay > 0 ? "extra-effect-play" : ""}><Artwork item={effect} /></span>
          <button type="button" className="btn btn-soft" onClick={() => setReplay((n) => n + 1)}>{ar ? "تجربة التأثير" : "Play effect"}</button>
        </div>
        <button type="button" className="btn btn-soft" onClick={() => { setSelection(initialExtraSelection()); setReplay(0); }}>{ar ? "إعادة ضبط المعاينة" : "Reset preview"}</button>
      </section>
    </div>
  </section>;
}
