import XCTest

/// Pairs with a Terminalvas running on this Mac and drives it: npm run's e2e starts the Mac side and passes
/// the pairing link (TEST_RUNNER_PAIR_URL_FILE), screenshots go to TEST_RUNNER_SHOTS_DIR.
final class RemoteFlowTests: XCTestCase {
    private var shots: String { ProcessInfo.processInfo.environment["SHOTS_DIR"] ?? NSTemporaryDirectory() }

    private func shot(_ name: String) {
        let png = XCUIScreen.main.screenshot().pngRepresentation
        try? png.write(to: URL(fileURLWithPath: shots).appendingPathComponent("\(name).png"))
    }

    func testPairOpenTypeAndClose() throws {
        let env = ProcessInfo.processInfo.environment
        let link = try String(contentsOfFile: try XCTUnwrap(env["PAIR_URL_FILE"]), encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
        let app = XCUIApplication()
        app.launchEnvironment["TERMINALVAS_PAIR_URL"] = link
        app.launch()

        // Paired and connected: the + button is enabled.
        let plus = app.buttons["new"]
        wait(for: [expectation(for: NSPredicate(format: "exists == true AND isEnabled == true"), evaluatedWith: plus)], timeout: 25)
        sleep(1)
        shot("01-board")

        // A new plain terminal, opened right away.
        plus.tap()
        app.buttons["Terminal"].firstMatch.tap()
        sleep(3)
        shot("02-terminal")

        app.typeText("echo IOS_$((6*7)) && pwd\n")
        sleep(2)
        shot("03-typed")

        // Back to the board; it lists the new terminal.
        app.navigationBars.buttons.element(boundBy: 0).tap()
        sleep(1)
        shot("04-board-after")
    }
}
