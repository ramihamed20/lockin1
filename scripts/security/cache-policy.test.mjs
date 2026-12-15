import {test} from "node:test";
import assert from "node:assert/strict";
import {notificationFromPush} from "../../frontend/src/pwa/pushMessage.js";
import {allowsRuntimeResponse, allowsSharedAsset} from "../../frontend/src/pwa/cachePolicy.js";
for (const [name, value, expected] of [
  ["Vary","Accept-Encoding, Cookie",false], ["Vary","*",false],
  ["Vary","aUTHorization",false], ["Vary","Accept-Encoding",true],
  ["Cache-Control","public, PRIVATE=\"foo\"",false], ["Cache-Control","no-store",false],
  ["Cache-Control","max-age=1, no-cache",false], ["Cache-Control","public, immutable",true],
]) test(name+" "+value,()=>assert.equal(allowsSharedAsset(new Headers({[name]:value})),expected));

test("runtime hits and writes require a shared full response", () => {
  const asset = {status: 200, type: "basic", redirected: false, headers: new Headers()};
  assert.equal(allowsRuntimeResponse(asset), true);
  for (const change of [{status: 206}, {redirected: true}, {type: "opaque"},
    {headers: new Headers({Vary: "Cookie"})}, {headers: new Headers({"Cache-Control": "private"})}]) {
    assert.equal(allowsRuntimeResponse({...asset, ...change}), false);
  }
});

test("push delivery requires a complete current owner marker", () => {
  const payload = {id: "11111111-1111-4111-8111-111111111111", title: "Study", body: "Ready",
    expires_at: "2030-01-01", binding: "device"};
  const owner = {userId: "alice", binding: "device"};
  assert.ok(notificationFromPush(payload, owner, 1));
  for (const marker of [{}, {binding: "device"}, {...owner, binding: " "}, {...owner, userId: ""}]) {
    assert.equal(notificationFromPush({...payload, binding: marker.binding}, marker, 1), null);
  }
});
