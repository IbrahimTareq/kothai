// swift-tools-version: 6.0
import PackageDescription

// The share core, built and tested on the Mac with `swift test`. The app's
// module (podspec) and the share extension (symlink) compile ios/Core directly.
let package = Package(
  name: "KothaiCore",
  platforms: [.iOS(.v17), .macOS(.v14)],
  targets: [
    .target(name: "KothaiCore", path: "ios/Core"),
    .testTarget(name: "KothaiCoreTests", dependencies: ["KothaiCore"], path: "ios/CoreTests"),
  ]
)
