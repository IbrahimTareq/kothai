// The version is written in package.json only, which is the file Release Please
// bumps: a second copy in app.json would stay behind and ship an old number.
const { version } = require('./package.json')
const { buildNumber } = require('./version')

// The Play build and the APK of one release carry the same number, so either
// installs over the other. The share extension takes both from here too.
module.exports = ({ config }) => ({
  ...config,
  version,
  ios: { ...config.ios, buildNumber: String(buildNumber(version)) },
  android: { ...config.android, versionCode: buildNumber(version) },
})
