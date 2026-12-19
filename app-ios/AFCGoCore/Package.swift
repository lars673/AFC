// swift-tools-version: 5.9
// AFC Go Rekorder-Kern: IGC-Datei, Druckhöhe, Vario, Start/Landung, Dateiablage.
// Nur Foundation, damit `swift test` auf dem Mac (GitHub Actions) ohne iPhone läuft.
import PackageDescription

let package = Package(
    name: "AFCGoCore",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [
        .library(name: "AFCGoCore", targets: ["AFCGoCore"])
    ],
    targets: [
        .target(name: "AFCGoCore"),
        .testTarget(name: "AFCGoCoreTests", dependencies: ["AFCGoCore"])
    ]
)
