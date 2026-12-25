// swift-tools-version: 5.9
import PackageDescription

// Exercise the same logic the app builds, without a simulator.
let package = Package(
    name: "FitTrackCore",
    targets: [
        .target(name: "FitTrackCore", path: "Core"),
        .testTarget(name: "FitTrackCoreTests", dependencies: ["FitTrackCore"], path: "Tests")
    ]
)
