import { readFileSync } from "node:fs";

const read = (relativePath) => readFileSync(new URL(relativePath, import.meta.url), "utf8");
const placeholder = "<!-- lock-in:signature -->";

export function inlineBrandMotion(html) {
  if (!html.includes(placeholder)) return html;

  const original = read("../public/icons/lockin-logo-transparent.svg");
  const viewBox = original.match(/\bviewBox="([^"]+)"/)?.[1];
  const gold = original.match(/<linearGradient id="gold"[\s\S]*?<\/linearGradient>/)?.[0];
  // The comments in the original artwork identify its five independent paths.
  // Fail the build if an asset update needs corresponding choreography changes.
  const paths = new Map(Array.from(
    original.matchAll(/<!-- (.*?) -->\s*<path d="([^"]+)"\s*\/>/g),
    ([, label, coordinates]) => [label, coordinates]
  ));
  const values = {
    viewBox,
    gold: gold?.replace('id="gold"', 'id="signature-gold"'),
    l: paths.get("Initial L"),
    arch: paths.get("n-shaped arch"),
    cap: paths.get("Graduation cap"),
    ribbon: paths.get("Ribbon: part of the learning icon"),
    tassel: paths.get("Cap tassel")
  };
  const mark = read("../brand-motion/lockup.html").replace(/{{(\w+)}}/g, (_, key) => {
    if (!values[key]) throw new Error(`Missing Lock-in artwork data for ${key}`);
    return values[key];
  });
  return html.replace(placeholder, () => mark);
}

export function brandMotionPlugin(signatureEnabled) {
  function transformOpening(html) {
    if (signatureEnabled || !html.includes(placeholder)) return inlineBrandMotion(html);
    return html
      .replace(/^    <script defer src="%BASE_URL%startup-motion\.js"><\/script>\n/m, "")
      .replace(
        /^    <div id="root"><\/div>\n    <div id="startup-intro"[\s\S]*?^    <\/div>/m,
        () => read("../brand-motion/startup-poster.html").trimEnd()
      );
  }

  return {
    name: "lock-in-inline-brand-motion",
    transformIndexHtml: { order: "pre", handler: transformOpening }
  };
}
