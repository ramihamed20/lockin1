import test from "node:test";
import assert from "node:assert/strict";
import postcss from "postcss";
import dedupeCss from "../scripts/dedupe-css.cjs";

const transform = async (css) => (await postcss([dedupeCss()]).process(css, { from: undefined })).css;

test("dedupes identical rules without moving the winning cascade declaration", async () => {
  const css = ".a{color:red}.b{color:blue}.a{color:green}.a{color:red}";
  assert.equal(await transform(css), ".b{color:blue}.a{color:green}.a{color:red}");
});

test("preserves fallbacks, important rules, separate layers, media, and keyframes", async () => {
  const css = [
    ".a{display:block;display:grid}.a{display:grid;display:block}",
    ".a{color:red!important}.a{color:red}",
    "@layer one{.a{color:red}}@layer two{.a{color:red}}",
    "@media(max-width:600px){.a{color:red}}",
    "@keyframes k{0%{opacity:0}50%{opacity:1}0%{opacity:0}}"
  ].join("");
  assert.equal(await transform(css), css);
});

test("dedupes within a single conditional block only", async () => {
  assert.equal(await transform("@media(max-width:600px){.a{color:red}.a{color:red}}"), "@media(max-width:600px){.a{color:red}}");
});
