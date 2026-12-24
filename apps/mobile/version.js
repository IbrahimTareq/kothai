// The number the stores and Android order builds by. Play refuses an upload that
// is not higher than the last, and a phone will not install a lower APK over it.
// Two digits each for minor and patch: 1.0.100 would get 1.1.0's number, so
// anything this cannot order stops the build.
function buildNumber(version) {
  const parts = /^(\d+)\.(\d{1,2})\.(\d{1,2})$/.exec(version)
  if (!parts) throw new Error(`No build number for version "${version}": it must be x.y.z, with y and z below 100`)
  const [, major, minor, patch] = parts.map(Number)
  return major * 10000 + minor * 100 + patch
}

module.exports = { buildNumber }
