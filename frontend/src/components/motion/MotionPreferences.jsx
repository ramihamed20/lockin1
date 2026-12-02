import { useId } from "react";
import { useI18n } from "../I18nProvider.jsx";
import { useMotionPolicy } from "./MotionProvider.jsx";
import { MOTION_PREFS } from "../../lib/motionPolicy.js";

const labels = {
  en: { title: "Motion and effects", auto: "Auto", full: "Full motion", light: "Light motion", reduced: "Reduced motion", system: "Your device currently requests reduced motion." },
  ar: { title: "الحركة والتأثيرات", auto: "تلقائي", full: "حركة كاملة", light: "حركة خفيفة", reduced: "تقليل الحركة", system: "إعداد جهازك يطلب تقليل الحركة حاليًا." }
};

export default function MotionPreferences() {
  const { locale } = useI18n();
  const { enabled, preference, systemReduced, setPreference } = useMotionPolicy();
  const id = useId();
  if (!enabled) return null;
  const copy = labels[locale] || labels.en;
  return <div className="ui-group-block settings-v2-block">
    <h3 className="ui-group-title">{copy.title}</h3>
    <div className="ui-group settings-v2-pad">
      <label className="field" htmlFor={id}>
        <span>{copy.title}</span>
        <select id={id} value={preference} onChange={(event) => setPreference(event.target.value)}>
          {MOTION_PREFS.map((option) => <option key={option} value={option}>{copy[option]}</option>)}
        </select>
      </label>
      {systemReduced && <p role="status">{copy.system}</p>}
    </div>
  </div>;
}
