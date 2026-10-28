import SwiftUI

// Use the property wrapper explicitly across SDKs that also provide a State macro.
typealias ViewState<Value> = SwiftUI.State<Value>

@main
struct NorthstarAirApp: App {
    @StateObject private var api = AirlineAPI()
    var body: some Scene {
        WindowGroup {
            TabView {
                NavigationStack { ExploreView() }
                    .tabItem { Label("Explore", systemImage: "airplane") }
                NavigationStack { TripsView() }
                    .tabItem { Label("My trips", systemImage: "ticket") }
                NavigationStack { AccountView() }
                    .tabItem { Label("Account", systemImage: "person.crop.circle") }
            }
            .tint(.indigo)
            .environmentObject(api)
            .task { await api.connect() }
        }
    }
}

struct ErrorNotice: View {
    let message: String
    var body: some View {
        Label(message, systemImage: "exclamationmark.circle")
            .foregroundStyle(.red).font(.callout).accessibilityAddTraits(.updatesFrequently)
    }
}
struct FlightCard: View {
    let flight: Flight
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(flight.flight_no).font(.caption.bold()).foregroundStyle(.secondary)
                Spacer()
                Text(flightDate(flight.departure)).font(.caption)
            }
            HStack {
                VStack(alignment: .leading) {
                    Text(flight.origin).font(.title.bold())
                    Text(flightTime(flight.departure)).font(.caption)
                }
                Spacer()
                Image(systemName: "airplane").foregroundStyle(.indigo)
                Spacer()
                VStack(alignment: .trailing) {
                    Text(flight.destination).font(.title.bold())
                    Text(flightTime(flight.arrival)).font(.caption)
                }
            }
            Text(flight.aircraft_model).font(.subheadline).foregroundStyle(.secondary)
            HStack {
                Text("From \(money(flight.price_cents))").bold()
                Spacer()
                Text("\(flight.seats_left) seats left").font(.caption)
            }
        }.padding(.vertical, 8)
    }
}
struct ExploreView: View {
    @EnvironmentObject private var api: AirlineAPI
    @ViewState private var airports: [Airport] = []
    @ViewState private var flights: [Flight] = []
    @ViewState private var from = ""
    @ViewState private var to = ""
    @ViewState private var date = Date()
    @ViewState private var filterDate = false
    @ViewState private var loading = false
    @ViewState private var error: String?
    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Text("THE SKY IS CALLING").font(.caption.weight(.bold)).foregroundStyle(.indigo)
                    Text("Your next journey.").font(.largeTitle.bold())
                    Text("Find your flight. Make it yours.").foregroundStyle(.secondary)
                }.padding(.vertical, 8)
            }
            Section("Find a flight") {
                Picker("From", selection: $from) {
                    Text("Any airport").tag("")
                    ForEach(airports) { Text("\($0.city) (\($0.code))").tag($0.code) }
                }
                Picker("To", selection: $to) {
                    Text("Any airport").tag("")
                    ForEach(airports) { Text("\($0.city) (\($0.code))").tag($0.code) }
                }
                Toggle("Choose a departure date", isOn: $filterDate)
                if filterDate { DatePicker("Departure", selection: $date, in: Date()..., displayedComponents: .date) }
                Button { Task { await search() } } label: {
                    HStack { Text("Search flights"); Spacer(); Image(systemName: "arrow.up.right") }
                }.disabled(loading || !api.ready)
            }
            if loading { ProgressView("Finding flights…") }
            if let error { ErrorNotice(message: error) }
            if let connectionError = api.connectionError {
                ErrorNotice(message: connectionError)
                Button("Retry connection") { Task { await api.connect(); await search() } }
                Text("You can change the server address in Account.").font(.caption)
            }
            Section("Upcoming flights") {
                if !loading && flights.isEmpty && api.ready { Text("No matching flights. Try other airports or dates.").foregroundStyle(.secondary) }
                ForEach(flights) { flight in
                    NavigationLink { BookingFlow(flight: flight) } label: { FlightCard(flight: flight) }
                }
            }
            Text("Flight booking demo · Payments are simulated").font(.caption).foregroundStyle(.secondary)
        }
        .navigationTitle("Northstar Air")
        .task(id: api.ready) {
            guard api.ready else { return }
            do { let response: AirportsResponse = try await api.request("airports"); airports = response.airports }
            catch { self.error = error.localizedDescription }
            await search()
        }
        .refreshable { await api.connect(); await search() }
    }
    private func search() async {
        guard api.ready else { return }
        loading = true; error = nil
        defer { loading = false }
        do {
            let response: FlightsResponse = try await api.request("flights", query: [
                URLQueryItem(name: "from", value: from), URLQueryItem(name: "to", value: to),
                URLQueryItem(name: "date", value: filterDate ? Traveler.dateString(date) : "")])
            flights = response.flights
        } catch { flights = []; self.error = error.localizedDescription }
    }
}
