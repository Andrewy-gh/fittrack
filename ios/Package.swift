// swift-tools-version: 5.9
import PackageDescription

// Exercise the same clock source the app builds, without a simulator.
let package = Package(
    name: "WorkoutClock",
    targets: [
        .target(name: "WorkoutClock", path: "Clock"),
        .testTarget(name: "WorkoutClockTests", dependencies: ["WorkoutClock"], path: "Tests")
    ]
)
