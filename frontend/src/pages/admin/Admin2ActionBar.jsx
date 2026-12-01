import { Link } from "react-router-dom";
import { canOpenStudioArea, STUDIO_AREAS } from "../../lib/studioAreas.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { departments, titles } from "../../features/admin/navigation.js";
import { Icon } from "../../lib/icons.jsx";

export default function Admin2ActionBar({ active, operationsSession }) {
  const { locale } = useI18n();
  const ar = locale === "ar";
  if (active === "overview") return null;

  const current = STUDIO_AREAS.find(([key]) => key === active);
  if (!current) return null;
  const department = departments.find(([, , keys]) => keys.includes(active));
  const destinations = department?.[2]
    .map(key => STUDIO_AREAS.find(([area]) => area === key))
    .filter(area => area && canOpenStudioArea(operationsSession, area[0], area[2])) ?? [];
  const title = titles[active]?.[Number(ar)] ?? current[1];

  return <header className="a3-workspace-intro">
    <div className="a3-workspace-heading">
      <span className="a3-workspace-symbol"><Icon name={current[3]} size={27} aria-hidden="true" /></span>
      <div>
        {department && <p>{department[Number(ar)]}</p>}
        <h1>{title}</h1>
      </div>
    </div>
    {destinations.length > 1 && <nav className="a3-workspace-tabs" aria-label={ar ? "أقسام مساحة العمل" : "Workspace sections"}>
      {destinations.map(([key, fallback, , icon]) => <Link
        key={key}
        to={`/operations/admin/${key}`}
        aria-current={key === active ? "page" : undefined}
      >
        <Icon name={icon} size={17} aria-hidden="true" />
        <span>{titles[key]?.[Number(ar)] ?? fallback}</span>
      </Link>)}
    </nav>}
  </header>;
}
