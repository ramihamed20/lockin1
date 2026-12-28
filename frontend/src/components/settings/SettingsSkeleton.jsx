import { useLocation } from "react-router-dom";
import { resolveSettingsSection } from "../../lib/settingsNavigation.js";
import "./SettingsSkeleton.css";

// The same layout covers route code, section modules and data reads.
const layouts = {
  wallet: ["title", "balance", "actions", "payment", "payment", "payment"],
  list: ["profile", "search", "menu", "menu"],
  account: ["profile", "row", "menu"],
  security: ["credentials", "providers", "row"],
  devices: ["actions", "title", "device", "device"],
  billing: ["title", "plan", "title", "payment", "payment"],
  privacy: ["row", "title", "links"],
  companion: ["portrait", "title", "actions"],
  appearance: ["title", "themes", "switch", "title", "icons"],
  notifications: ["switch", "title", "switch", "switch", "row"],
  offline: ["plan", "switch", "title", "device", "device"],
  personalization: ["title", "switch", "links"],
  subjects: ["title", "links", "field", "field", "submit"],
  suggest: ["field", "message", "submit", "title", "row"],
  updates: ["profile", "plan", "submit"],
  about: ["title", "intro", "links", "row"],
  support: ["intro", "row", "title", "menu"]
};

function Bar({ type = "line" }) {
  return <span className={"skeleton sk-" + type} />;
}

function Row({ type }) {
  return <div className={"sk-row sk-row-" + type}>
    {type !== "switch" && <Bar type="icon" />}
    <span className="sk-label"><Bar />{type !== "link" && <Bar type="short" />}</span>
    <Bar type={type === "switch" ? "toggle" : type === "payment" ? "amount" : "end"} />
  </div>;
}

function Block({ type }) {
  switch (type) {
    case "menu":
    case "links":
      return <div className="sk-group">{Array.from({ length: type === "menu" ? 5 : 3 }, (_, i) => <Row type="link" key={i} />)}</div>;
    case "credentials":
      return <div className="sk-group"><Row type="profile" /><Block type="actions" /></div>;
    case "actions":
    case "providers":
    case "themes":
    case "icons":
      return <div className={"sk-grid sk-" + type}>{Array.from({ length: type === "themes" || type === "icons" ? 4 : 2 }, (_, i) => <Bar type="tile" key={i} />)}</div>;
    case "profile":
    case "row":
    case "switch":
    case "device":
    case "payment":
      return <Row type={type} />;
    case "intro":
      return <div className="sk-label"><Bar /><Bar /><Bar type="short" /></div>;
    default:
      return <Bar type={type} />;
  }
}

export default function SettingsSkeleton({ variant }) {
  const params = new URLSearchParams(useLocation().search);
  const { section } = resolveSettingsSection(params.get("section"), params.get("token"), params.get("focus"));
  const layout = variant || section || "list";
  return <div aria-hidden="true" className="settings-skeleton" data-layout={layout}>
    {layouts[layout].map((type, index) => <Block key={index} type={type} />)}
  </div>;
}
