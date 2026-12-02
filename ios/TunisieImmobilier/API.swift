import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

enum Category: String, CaseIterable, Identifiable, Codable {
    case land
    case agriculturalLand = "agricultural_land"
    case guesthouse

    var id: String { rawValue }
    var name: String {
        switch self {
        case .land: "Terrain"
        case .agriculturalLand: "Terrain agricole"
        case .guesthouse: "Maison d’hôtes"
        }
    }
}

enum KnownValue: String, CaseIterable, Identifiable, Codable {
    case yes, no, unknown

    var id: String { rawValue }
    var name: String {
        switch self {
        case .yes: "Oui"
        case .no: "Non"
        case .unknown: "Inconnu"
        }
    }
}

struct Commune: Decodable, Identifiable {
    let id: String
    let name: String
    let governorate: String
}

struct ListingAttributes: Codable {
    var areaM2: Decimal?
    var usage: String?
    var buildability: KnownValue?
    var farmingType: String?
    var irrigation: KnownValue?
    var rooms: Int?
    var guestCapacity: Int?
    var amenities: [String]?
}

struct Listing: Decodable, Identifiable {
    struct Location: Decodable {
        let latitude: Double
        let longitude: Double
    }

    let id: String
    let category: Category
    let title: String
    let description: String?
    let priceMillimes: Int
    let attributes: ListingAttributes?
    let commune: Commune
    let map: Location?
    let photos: [String]?
}

struct Page<Value: Decodable>: Decodable {
    let items: [Value]
    let nextCursor: String?
}

struct ListingInput: Encodable {
    let category: Category
    let title: String
    let description: String
    let priceMillimes: Int
    let communeId: String
    let attributes: ListingAttributes
    let photo: PhotoUpdate?
}

enum PhotoUpdate: Encodable {
    case replace(Data)
    case remove

    func encode(to encoder: Encoder) throws {
        var value = encoder.singleValueContainer()
        switch self {
        case .replace(let bytes): try value.encode(bytes.base64EncodedString())
        case .remove: try value.encodeNil()
        }
    }
}

struct Draft: Decodable {
    let id: String
    let status: String
}

struct SMSChallenge: Decodable {
    let challengeId: String
    let maskedPhone: String
    let resendAt: String
}

struct APIResponse<Value> {
    let value: Value
    let etag: String?

    func requireETag() throws -> String {
        guard let etag else { throw APIError.missingVersion }
        return etag
    }
}

enum APIError: LocalizedError {
    case invalidResponse
    case missingVersion
    case rejected(Int, String?)

    var errorDescription: String? {
        switch self {
        case .invalidResponse: "La réponse du serveur est illisible."
        case .missingVersion: "La version du brouillon manque. Réessaie."
        case let .rejected(status, message): message ?? "Requête refusée (HTTP \(status))."
        }
    }
}

struct API {
    private struct ErrorEnvelope: Decodable {
        struct Detail: Decodable { let message: String }
        let error: Detail
    }

    private let baseURL = URL(string: "http://localhost:3000/v1")!

    func communes(cursor: String? = nil) async throws -> Page<Commune> {
        try await request("communes", query: [item("cursor", cursor)]).value
    }

    func listings(category: Category?, commune: String?, cursor: String? = nil, searchId: String? = nil) async throws -> Page<Listing> {
        try await request("listings", query: [
            item("category", category?.rawValue), item("communeId", commune), item("cursor", cursor), item("searchId", searchId),
            item("platform", searchId == nil ? nil : "ios")
        ]).value
    }

    func listing(id: String, searchId: String?) async throws -> Listing {
        try await request("listings/\(id)", query: [item("searchId", searchId)]).value
    }

    func publicPhotoURL(path: String) -> URL? {
        guard path.hasPrefix("/v1/listings/"),
              let url = URL(string: path, relativeTo: baseURL)?.absoluteURL else {
            return nil
        }
        return url
    }

    func create(_ category: Category) async throws -> APIResponse<Draft> {
        try await request("me/listings", method: "POST", privateRoute: true, body: encode(["category": category.rawValue]))
    }

    func update(_ id: String, input: ListingInput, etag: String) async throws -> APIResponse<Draft> {
        try await request("me/listings/\(id)", method: "PATCH", privateRoute: true, etag: etag, body: encode(input))
    }

    func setPhone(_ id: String, phone: String, etag: String) async throws -> APIResponse<Draft> {
        try await request("me/listings/\(id)/phone", method: "PUT", privateRoute: true, etag: etag, body: encode(["phone": phone]))
    }

    func sendCode(_ id: String, etag: String) async throws -> APIResponse<SMSChallenge> {
        try await request("me/listings/\(id)/sms-challenges", method: "POST", privateRoute: true, etag: etag, body: encode([String: String]()))
    }

    func verifyCode(_ id: String, challenge: String, code: String, etag: String) async throws -> APIResponse<Draft> {
        try await request("me/listings/\(id)/sms-challenges/\(challenge)/verify", method: "POST", privateRoute: true, etag: etag, body: encode(["code": code]))
    }

    func draft(_ id: String) async throws -> APIResponse<Draft> {
        try await request("me/listings/\(id)", privateRoute: true)
    }

    func submit(_ id: String, etag: String) async throws -> APIResponse<Draft> {
        try await request("me/listings/\(id)/submit", method: "POST", privateRoute: true, etag: etag, body: encode([String: String]()))
    }

    private func item(_ name: String, _ value: String?) -> URLQueryItem? {
        value.map { URLQueryItem(name: name, value: $0) }
    }

    private func encode<Value: Encodable>(_ value: Value) throws -> Data {
        try JSONEncoder().encode(value)
    }

    private func request<Value: Decodable>(
        _ path: String, method: String = "GET", privateRoute: Bool = false,
        etag: String? = nil, query: [URLQueryItem?] = [], body: Data? = nil
    ) async throws -> APIResponse<Value> {
        var components = URLComponents(url: baseURL.appendingPathComponent(path), resolvingAgainstBaseURL: false)!
        let queryItems = query.compactMap { $0 }
        if !queryItems.isEmpty { components.queryItems = queryItems }
        var request = URLRequest(url: components.url!)
        request.httpMethod = method
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        if privateRoute { request.setValue("Bearer dev-particulier", forHTTPHeaderField: "Authorization") }
        if let etag { request.setValue(etag, forHTTPHeaderField: "If-Match") }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw APIError.invalidResponse }
        if !(200..<300).contains(response.statusCode) {
            let envelope = try? JSONDecoder().decode(ErrorEnvelope.self, from: data)
            throw APIError.rejected(response.statusCode, envelope?.error.message)
        }
        let value = try JSONDecoder().decode(Value.self, from: data)
        return APIResponse(value: value, etag: response.value(forHTTPHeaderField: "ETag"))
    }
}
