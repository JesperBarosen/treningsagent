import XCTest

/// What only an iPhone can show: the real Keychain, the keyboard, the start of the app and its icon.
/// GitHub runs it in a simulator (.github/workflows/ios-simulator.yml) against e2e/layout/mock-auth.ts.
/// The rest of the app's pages is tested on every computer: npm run test:app.
final class AppUITests: XCTestCase {
    let app = XCUIApplication()

    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }

    /// The workflow gives the first of these a build that is always dark.
    func testSignInPageAndDemoInTheDark() { look("dark") }
    func testSignInPageAndDemoInTheLight() { look("light") }

    /// Signs in, and is still signed in when the app starts again. Leaves the sign-in there.
    func testSignInSurvivesARestart() {
        app.launch()
        signIn()
        photo("today-signed-in")
        app.terminate()
        app.launch()
        XCTAssertTrue(app.links["Today"].waitForExistence(timeout: 60), "the sign-in is gone after a restart")
        XCTAssertFalse(app.secureTextFields["Password"].exists)
        photo("today-after-restart")

        app.links["Coach"].tap()
        // The first time on a phone: the text about data comes before the message box.
        let understood = app.buttons["I understand"]
        if understood.waitForExistence(timeout: 20) {
            photo("coach-data-step")
            understood.tap()
        }
        let message = app.textViews.firstMatch
        XCTAssertTrue(message.waitForExistence(timeout: 60))
        type("hello", in: message)
        photo("coach-keyboard")
    }

    /// Runs after the app was deleted while it was signed in.
    func testANewInstallStartsSignedOut() {
        app.launch()
        XCTAssertTrue(app.secureTextFields["Password"].waitForExistence(timeout: 60))
        XCUIDevice.shared.press(.home)
        sleep(2)
        let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for _ in 0..<3 where !home.icons["Treningsagent"].isHittable { home.swipeLeft() }
        photo("icon")
    }

    private func look(_ name: String) {
        app.launch()
        let email = app.textFields["Email"], password = app.secureTextFields["Password"]
        XCTAssertTrue(email.waitForExistence(timeout: 60))
        photo("sign-in-\(name)")
        type("me@example.test", in: email)
        photo("sign-in-keyboard-email-\(name)")
        type("right", in: password)
        photo("sign-in-keyboard-password-\(name)")

        app.terminate()
        app.launch()
        let demo = app.links["Try the demo"]
        XCTAssertTrue(demo.waitForExistence(timeout: 60))
        demo.tap()
        XCTAssertTrue(app.links["Plan"].waitForExistence(timeout: 60))
        sleep(2)
        photo("demo-today-\(name)")
        for tab in ["Plan", "Coach", "Sessions", "Dashboard"] {
            app.links[tab].firstMatch.tap()
            sleep(2)
            photo("demo-\(tab.lowercased())-\(name)")
        }
    }

    private func signIn() {
        let email = app.textFields["Email"]
        XCTAssertTrue(email.waitForExistence(timeout: 60))
        type("me@example.test", in: email)
        type("right\n", in: app.secureTextFields["Password"])
        let notNow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Not Now"]
        if notNow.waitForExistence(timeout: 4) { notNow.tap() }
        XCTAssertTrue(app.links["Today"].waitForExistence(timeout: 60), "the sign-in did not open Today")
    }

    /// Types, and checks that the field stands above the keyboard while it does.
    private func type(_ text: String, in field: XCUIElement) {
        field.tap()
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 10), "no keyboard on the screen")
        let tip = app.buttons["Continue"] // what a new iPhone says about its keyboard
        if tip.exists { tip.tap() }
        sleep(1)
        XCTAssertLessThanOrEqual(field.frame.maxY, keyboard.frame.minY, "the keyboard covers the field")
        XCTAssertGreaterThanOrEqual(field.frame.minY, 0)
        field.typeText(text)
    }

    private func photo(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}