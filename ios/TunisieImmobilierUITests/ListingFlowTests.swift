import Foundation
import XCTest

final class ListingFlowTests: XCTestCase {
    @MainActor
    func testListingBecomesVisibleAfterModeration() async throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        let title = "Terrain recette iOS"
        app.launch()
        XCTAssertTrue(app.staticTexts["Terrain à Tunis"].waitForExistence(timeout: 20))
        app.tabBars.buttons["Déposer"].tap()

        enter("Titre", title, in: app)
        enter("deposit-description", "Dossier fictif iOS", in: app)
        enter("Prix en dinars", "40000", in: app)
        reveal(app.buttons["deposit-commune"], in: app).tap()
        let tunis = app.buttons["Tunis"]
        XCTAssertTrue(tunis.waitForExistence(timeout: 10))
        tunis.tap()
        enter("Surface en m²", "250", in: app)
        enter("Usage", "Habitation", in: app)
        enter("8 chiffres", "00000042", in: app)
        reveal(app.buttons["Recevoir le code"], in: app).tap()

        let code = app.textFields["Code à six chiffres"]
        XCTAssertTrue(code.waitForExistence(timeout: 15))
        code.tap()
        code.typeText("000000")
        reveal(app.buttons["Vérifier"], in: app).tap()
        XCTAssertTrue(app.staticTexts["SMS_CODE_INVALID"].waitForExistence(timeout: 10))
        code.tap()
        code.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 6) + "123456")
        reveal(app.buttons["Vérifier"], in: app).tap()
        let submit = app.buttons["Soumettre à la modération"]
        XCTAssertTrue(submit.waitForExistence(timeout: 15))
        reveal(submit, in: app).tap()
        XCTAssertTrue(app.staticTexts["Annonce en modération"].waitForExistence(timeout: 15))

        let (payload, pendingResponse) = try await request("/me/listings?status=pending", token: "dev-particulier")
        XCTAssertEqual(pendingResponse.statusCode, 200)
        let page = try JSONDecoder().decode(PendingPage.self, from: payload)
        let listing = try XCTUnwrap(page.items.first { $0.title == title })
        let listingPath = "/listings/\(listing.id)"
        let (_, before) = try await request(listingPath)
        XCTAssertEqual(before.statusCode, 404)
        let adminPath = "/admin" + listingPath
        let (_, review) = try await request(adminPath, token: "dev-admin")
        XCTAssertEqual(review.statusCode, 200)
        let etag = try XCTUnwrap(review.value(forHTTPHeaderField: "ETag"))
        let (_, approved) = try await request(adminPath + "/decisions", token: "dev-admin", etag: etag)
        XCTAssertEqual(approved.statusCode, 200)

        app.tabBars.buttons["Recherche"].tap()
        reveal(app.buttons["Rechercher"], in: app).tap()
        let result = app.staticTexts[title]
        XCTAssertTrue(result.waitForExistence(timeout: 15))
        reveal(result, in: app).tap()
        XCTAssertTrue(app.staticTexts["Dossier fictif iOS"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.staticTexts["Localisation approximative"].exists)
    }

    private func reveal(_ element: XCUIElement, in app: XCUIApplication) -> XCUIElement {
        for _ in 0..<7 where !element.isHittable { app.swipeUp() }
        XCTAssertTrue(element.isHittable, "Élément inaccessible : \(element)")
        return element
    }

    private func enter(_ label: String, _ value: String, in app: XCUIApplication) {
        let field = app.descendants(matching: .any).matching(NSPredicate(
            format: "(elementType == %d OR elementType == %d) AND (label == %@ OR identifier == %@)",
            XCUIElement.ElementType.textField.rawValue, XCUIElement.ElementType.textView.rawValue, label, label
        )).firstMatch
        reveal(field, in: app).tap()
        field.typeText(value)
    }

    private struct PendingPage: Decodable {
        struct Item: Decodable { let id: String; let title: String }
        let items: [Item]
    }

    private func request(_ path: String, token: String? = nil, etag: String? = nil) async throws -> (Data, HTTPURLResponse) {
        var request = URLRequest(url: try XCTUnwrap(URL(string: "http://localhost:3000/v1" + path)))
        request.timeoutInterval = 10
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        if let etag {
            request.httpMethod = "POST"
            request.setValue(etag, forHTTPHeaderField: "If-Match")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = Data(#"{"decision":"approve"}"#.utf8)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        return (data, try XCTUnwrap(response as? HTTPURLResponse))
    }
}
