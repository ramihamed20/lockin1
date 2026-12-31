import { render } from "preact";
import { SubjectCardArt } from "../../frontend/src/components/learning/SubjectCardArt.jsx";
import { subjectCardTheme } from "../../frontend/src/lib/subjectCards.js";

const root = document.querySelector("main");
const origin = "__LOCKIN_ORIGIN__";
let nextId = 0;
const send = (method, params, request = true) => {
  window.parent.postMessage({jsonrpc:"2.0", ...(request ? {id: ++nextId} : {}), method, params}, "*");
};
function Card({item, ar}) {
  const caption = item.subject_title || item[ar ? "cohort_name_ar" : "cohort_name_en"];
  const theme = subjectCardTheme({slug:item.material_slug, title:item.subject_title || item.title});
  if (!item.url?.startsWith(origin + "/materials/catalog/")) return null;
  const open = (event) => {
    if (window.openai?.openExternal) {
      event.preventDefault();
      window.openai.openExternal({href:item.url});
    } else if (window.parent !== window) {
      event.preventDefault();
      send("ui/open-link", {url:item.url});
    }
  };
  return <article>
    <figure style={{background:`linear-gradient(140deg,${theme.start},${theme.end})`}}>
      <SubjectCardArt artKey={theme.key} />
    </figure>
    <div><small dir="auto">{caption}</small><b dir="auto">{item.title}</b></div>
    <a href={item.url} target="_blank" rel="noopener noreferrer" onClick={open}>
      {ar ? "افتح في Lock-in" : "Open in Lock-in"}
    </a>
  </article>;
}

function show(data, limit = 4) {
  if (!data) return;
  const ar = data.language === "ar";
  const items = data.subjects ?? data.sheets ?? (data.sheet ? [data.sheet] : []);
  document.documentElement.lang = ar ? "ar" : "en";
  document.documentElement.dir = ar ? "rtl" : "ltr";
  render(<>
    {!items.length && <p>{ar ? "لا توجد نتائج" : "No results"}</p>}
    {items.slice(0, limit).map(item => <Card item={item} ar={ar} />)}
    {items.length > limit && <button onClick={() => show(data, limit + 4)}>
      {ar ? "المزيد" : "Show more"}
    </button>}
  </>, root);
}

function theme(context) {
  if (["light","dark"].includes(context?.theme)) document.documentElement.style.colorScheme = context.theme;
}
window.addEventListener("message", ({source, data}) => {
  if (source !== window.parent || data?.jsonrpc !== "2.0") return;
  if (data.id === 1 && data.result) {
    theme(data.result.hostContext);
    send("ui/notifications/initialized", {}, false);
    new ResizeObserver(() => send("ui/notifications/size-changed", {height:root.offsetHeight}, false)).observe(root);
  }
  if (data.method === "ui/notifications/host-context-changed") theme(data.params);
  if (data.method === "ui/notifications/tool-result") show(data.params?.structuredContent);
});
window.addEventListener("openai:set_globals", event => show(event.detail?.globals?.toolOutput));
show(window.openai?.toolOutput);
send("ui/initialize", {appInfo:{name:"Lock-in",version:"0.1.0"},appCapabilities:{},protocolVersion:"2026-01-26"});
