import { useMemo, useState } from "react";
import { hasOperationalCapability } from "../../lib/authz.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import AdminContentManagement from "../../pages/AdminContentManagement.jsx";
import LofiScenesPanel from "../../pages/admin/LofiScenesPanel.jsx";
import { AdminSubTabs } from "../components/AdminUi.jsx";
import { createAdmin3Translator } from "../lib/admin3I18n.js";

export default function ContentStudioFeature({ operationsSession }) {
  const { locale } = useI18n();
  const tr = useMemo(() => createAdmin3Translator(locale), [locale]);
  const [tab, setTab] = useState("library");
  const canManage = hasOperationalCapability(operationsSession, "content.manage");

  return (
    <div className="a3-stack">
      <AdminSubTabs
        label={tr("secContent")}
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "library", label: tr("tabContentLibrary"), icon: "file" },
          { key: "media", label: tr("tabContentMedia"), icon: "sparkles" }
        ]}
      />
      {tab === "library" && <AdminContentManagement operationsSession={operationsSession} initialArea="sheets" />}
      {tab === "media" && <LofiScenesPanel canManage={canManage} />}
    </div>
  );
}
