/** Keep unreviewed motion out of production even if 0.1.6 becomes a release. */
export function shouldUseLivingCompanion({dev=false,release="",fixture=false}={}) {
  return dev===true || /^staging-[0-9a-f]{40}$/i.test(release) || fixture===true;
}
