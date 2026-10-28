import Foundation
import SwiftUI

struct User: Decodable {
    let id: Int
    let first_name: String
    let last_name: String
    let email: String
}
struct SessionInfo: Decodable { let user: User?; let csrf: String }
struct Airport: Decodable, Identifiable { var id: String { code }; let code: String; let city: String }
struct AirportsResponse: Decodable { let airports: [Airport] }
struct Flight: Decodable, Identifiable {
    let id: Int
    let flight_no: String
    let origin: String
    let destination: String
    let departure: String
    let arrival: String
    let price_cents: Int
    let aircraft_model: String
    let seats_total: Int
    let seats_left: Int
}
struct FlightsResponse: Decodable { let flights: [Flight] }
struct Seat: Decodable, Identifiable {
    let id: Int
    let seat_number: String
    let seat_class: String
    let occupied: Int
    let fare_cents: Int
    let cabin_name: String
}
struct Cabin: Decodable {
    let sections: [CabinSection]
}
struct CabinSection: Decodable {
    let name: String
    let rows: [CabinRow]
}
struct CabinRow: Decodable {
    let number: Int
    let blocks: [[Seat?]]
}
struct SeatMap: Decodable {
    let flight: Flight
    let seats: [Seat]
    let cabin: Cabin?
    let booking_token: String
    let fare_quote: String
}
struct Traveler: Encodable, Identifiable {
    var id = UUID()
    var first_name = ""
    var last_name = ""
    var birthDate = Calendar.current.date(from: DateComponents(year: 1990, month: 1, day: 1))!
    var seat_id: Int?
    enum CodingKeys: String, CodingKey { case first_name, last_name, date_of_birth, seat_id }
    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(first_name, forKey: .first_name)
        try container.encode(last_name, forKey: .last_name)
        try container.encode(Self.dateString(birthDate), forKey: .date_of_birth)
        try container.encodeIfPresent(seat_id, forKey: .seat_id)
    }
    static func dateString(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }
}
struct Booking: Decodable, Identifiable {
    let id: Int
    let reference: String
    let flight_no: String
    let origin: String
    let destination: String
    let departure: String
    let arrival: String
    let passengers: Int
    let total_cents: Int
    let status: String
}
struct BookingsResponse: Decodable { let bookings: [Booking] }
struct BookedPassenger: Decodable {
    let first_name: String
    let last_name: String
    let seat_number: String
    let cabin_name: String?
    let fare_cents: Int?
}
struct BookingDetail: Decodable { let booking: Booking; let passengers: [BookedPassenger]; let can_cancel: Bool }
struct BookingReceipt: Decodable { let reference: String }
struct Acknowledgment: Decodable { let ok: Bool }
struct ServerError: Decodable, LocalizedError { let error: String; var errorDescription: String? { error } }

@MainActor
final class AirlineAPI: ObservableObject {
    @Published var user: User?
    @Published var ready = false
    @Published var connectionError: String?
    @Published var baseAddress: String
    private var csrf = ""
    private var session = URLSession(configuration: .ephemeral)
    init() {
        baseAddress = UserDefaults.standard.string(forKey: "serverAddress") ?? "http://localhost:3001"
    }
    func connect() async {
        ready = false
        connectionError = nil
        do {
            let info: SessionInfo = try await request("session")
            user = info.user
            csrf = info.csrf
            ready = true
        } catch { connectionError = error.localizedDescription }
    }
    func setServer(_ address: String) async throws {
        let cleaned = address.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: cleaned), ["http", "https"].contains(url.scheme), url.host != nil,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
              url.path.isEmpty else { throw ServerError(error: "Enter a server address such as http://localhost:3001.") }
        guard url.scheme == "https" || ["localhost", "127.0.0.1"].contains(url.host!) || url.host!.hasSuffix(".local") else {
            throw ServerError(error: "Use HTTPS for a remote server, or your Mac’s .local hostname for local development.")
        }
        session.invalidateAndCancel()
        session = URLSession(configuration: .ephemeral)
        user = nil
        csrf = ""
        baseAddress = cleaned
        UserDefaults.standard.set(cleaned, forKey: "serverAddress")
        await connect()
    }
    func request<T: Decodable>(_ path: String, fields: [String: String]? = nil, query: [URLQueryItem] = []) async throws -> T {
        guard var parts = URLComponents(string: baseAddress + "/api/mobile/" + path) else { throw ServerError(error: "Check the server address in Account.") }
        if !query.isEmpty { parts.queryItems = query }
        guard let url = parts.url else { throw ServerError(error: "Invalid server address.") }
        var request = URLRequest(url: url)
        request.timeoutInterval = 30
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let fields {
            request.httpMethod = "POST"
            var values = fields
            values["_csrf"] = csrf
            let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
            request.httpBody = values.sorted(by: { $0.key < $1.key }).map { key, value in
                "\(key.addingPercentEncoding(withAllowedCharacters: allowed)!)=\(value.addingPercentEncoding(withAllowedCharacters: allowed)!)"
            }.joined(separator: "&").data(using: .utf8)
            request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw ServerError(error: "The server did not respond.") }
        guard (200..<300).contains(response.statusCode) else {
            if response.statusCode == 401 && path != "login" { user = nil }
            if let error = try? JSONDecoder().decode(ServerError.self, from: data) { throw error }
            throw ServerError(error: "Server returned \(response.statusCode). Check the server address and restart the updated backend.")
        }
        do { return try JSONDecoder().decode(T.self, from: data) }
        catch { throw ServerError(error: "The server response could not be read. Restart the updated backend and try again.") }
    }
    func login(email: String, password: String) async throws {
        let info: SessionInfo = try await request("login", fields: ["email": email, "password": password])
        user = info.user; csrf = info.csrf
    }
    func logout() async throws {
        let _: Acknowledgment = try await request("logout", fields: [:])
        user = nil
        await connect()
    }
}
func money(_ cents: Int) -> String { (Double(cents) / 100).formatted(.currency(code: "USD")) }
func flightTime(_ raw: String) -> String { String(raw.suffix(5)) + " UTC" }
func flightDate(_ raw: String) -> String { String(raw.prefix(10)) }
