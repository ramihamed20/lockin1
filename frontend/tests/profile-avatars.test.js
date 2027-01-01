import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const avatarComponent = readFileSync(fileURLToPath(new URL("../src/components/shared/UserAvatar.jsx", import.meta.url)), "utf8");
const editor = readFileSync(fileURLToPath(new URL("../src/components/account/ProfilePictureEditor.jsx", import.meta.url)), "utf8");
const profile = readFileSync(fileURLToPath(new URL("../src/pages/Profile.jsx", import.meta.url)), "utf8");
const layout = readFileSync(fileURLToPath(new URL("../src/components/layout/index.jsx", import.meta.url)), "utf8");
const responsive = readFileSync(fileURLToPath(new URL("../src/responsive.css", import.meta.url)), "utf8");
const avatarStyles = readFileSync(fileURLToPath(new URL("../src/components/shared/user-avatar.css", import.meta.url)), "utf8");
const avatarIds = [
  "cat-male-grayblue",
  "cat-female-calico",
  "cat-male-orange",
  "cat-male-tuxedo",
  "cat-female-lavender",
  "cat-female-pink"
];

test("the six supplied cat avatars are shipped as exact public assets and exposed by the shared resolver", () => {
  for (const id of avatarIds) {
    const source = fileURLToPath(new URL(`../public/avatars/${id}.webp`, import.meta.url));
    assert.ok(existsSync(source), `missing supplied avatar: ${id}`);
    assert.ok(statSync(source).size < 100_000, `avatar should be web-optimized: ${id}`);
    assert.equal(readFileSync(source).subarray(0, 4).toString("ascii"), "RIFF", `avatar should be WebP: ${id}`);
    assert.match(avatarComponent, new RegExp(`id: "${id}"`));
  }
  assert.match(avatarComponent, /avatar\?\.source === "custom"/);
  assert.match(avatarComponent, /fallbackAvatarId/);
});

test("the profile editor presents both default-avatar selection and validated custom uploads", () => {
  assert.match(editor, /DEFAULT_AVATARS\.map/);
  assert.match(editor, /image\/jpeg/);
  assert.match(editor, /image\/png/);
  assert.match(editor, /image\/webp/);
  assert.match(editor, /MAX_AVATAR_BYTES/);
  assert.match(editor, /URL\.createObjectURL/);
  assert.match(editor, /accountsApi\.uploadProfileAvatar/);
  assert.match(editor, /accountsApi\.updateProfile\(\{ avatarDefault/);
});

test("the redesigned student card keeps its ID metadata and a framed avatar responsive to screen size", () => {
  const cardStyles = readFileSync(new URL("../src/pages/profile-017.css", import.meta.url), "utf8");
  assert.match(profile, /className="profile-student-card" data-testid="profile-student-card"/);
  assert.match(profile, /className="profile-card-avatar-frame">\s*<UserAvatar\s+user=\{account\}\s+className="profile-card-avatar"/);
  assert.match(profile, /STUDENT CARD/);
  assert.match(profile, /STUDENT ID/);
  assert.match(cardStyles, /\.profile-card-avatar-frame\s*\{[^}]*width:\s*96px;[^}]*height:\s*96px;[^}]*padding:\s*4px;[^}]*border:/);
  assert.match(cardStyles, /\.profile-card-avatar-frame\s*\{[^}]*width:\s*82px;[^}]*height:\s*82px;/);
  assert.match(cardStyles, /\.profile-card-avatar\s*\{[^}]*width:\s*100%;[^}]*height:\s*100%;[^}]*object-fit:\s*cover;/);
});

test("the account menu uses the same resolved profile avatar as the header and profile page", () => {
  assert.match(layout, /account-menu-identity[\s\S]*<UserAvatar user=\{user\} className="account-menu-avatar"/);
  assert.doesNotMatch(layout, /account-menu-identity[\s\S]{0,300}assets\.mascot/);
  assert.match(responsive, /\.account-menu-identity \.account-menu-avatar \{[^}]*\bwidth: 32px;[^}]*\bheight: 32px;[^}]*\bflex: 0 0 32px;/);
  assert.match(responsive, /\.account-menu-identity \.account-menu-avatar \{[^}]*\bwidth: 34px;[^}]*\bheight: 34px;[^}]*\bflex-basis: 34px;/);
  assert.match(responsive, /\.account-menu-identity \.account-menu-avatar \{[^}]*\bmin-width: 0;[^}]*\bmax-width: 32px;/);
  assert.match(responsive, /\.account-menu-identity > div \{[^}]*\bflex: 1 1 0;/);
  assert.match(avatarStyles, /@layer primitives/);
});
