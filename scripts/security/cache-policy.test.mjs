import {test} from "node:test";
import assert from "node:assert/strict";
import {allowsSharedAsset} from "../../frontend/src/pwa/cachePolicy.js";
for (const [name, value, expected] of [
  ["Vary","Accept-Encoding, Cookie",false], ["Vary","*",false],
  ["Vary","aUTHorization",false], ["Vary","Accept-Encoding",true],
  ["Cache-Control","public, PRIVATE=\"foo\"",false], ["Cache-Control","no-store",false],
  ["Cache-Control","max-age=1, no-cache",false], ["Cache-Control","public, immutable",true],
]) test(name+" "+value,()=>assert.equal(allowsSharedAsset(new Headers({[name]:value})),expected));
