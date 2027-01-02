import { Link } from "react-router-dom";
import { useI18n } from "../components/I18nProvider.jsx";
import FreeAppearanceThemes from "../components/settings/FreeAppearanceThemes.jsx";
import { Page } from "../components/ui/index.jsx";

export default function FreeThemes({ user, activeTheme, onActiveThemeChange }) {
  const { t, locale } = useI18n();
  return (
    <Page title={t("route.themes")}>
      <FreeAppearanceThemes userId={user?.id} activeTheme={activeTheme} onActiveThemeChange={onActiveThemeChange} />
      <Link className="btn btn-soft" to="/settings?section=appearance">{locale === "ar" ? "الثيمات الأساسية والإعدادات" : "Basic themes and settings"}</Link>
    </Page>
  );
}
