import { GraduationCap, ArrowRightLeft } from "lucide-react";
import { Link } from "react-router-dom";
import { useI18n } from "../I18nProvider.jsx";

export function CurriculumSwitch({ university, to, showingPilot }) {
  const { t } = useI18n();
  const label = showingPilot ? t("pilot.primary") : t("materials.openNamed", { name: university });
  return <div className="curriculum-switch">
    <span><GraduationCap size={19} aria-hidden="true" />{showingPilot ? university : t("pilot.title")}</span>
    <Link className="btn btn-soft" to={to}><ArrowRightLeft size={16} aria-hidden="true" />{label}</Link>
  </div>;
}
