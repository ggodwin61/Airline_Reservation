import SwiftUI

struct BookingFlow: View {
    let flight: Flight
    @EnvironmentObject private var api: AirlineAPI
    @ViewState private var travelers = [Traveler()]
    @ViewState private var map: SeatMap?
    @ViewState private var activeTraveler = 0
    @ViewState private var error: String?
    @ViewState private var busy = false
    @ViewState private var confirmation: String?
    @ViewState private var confirmPayment = false
    var body: some View {
        Group {
            if api.user == nil {
                AccountView()
            } else if let confirmation {
                BookingDetailView(reference: confirmation)
            } else {
                Form {
                    Section { FlightCard(flight: flight) }
                    Section("Passengers") {
                        Stepper("\(travelers.count) traveler\(travelers.count == 1 ? "" : "s")", value: Binding(
                            get: { travelers.count }, set: { count in
                                while travelers.count < count { travelers.append(Traveler()) }
                                while travelers.count > count { travelers.removeLast() }
                                activeTraveler = min(activeTraveler, travelers.count - 1)
                            }), in: 1...6).disabled(busy)
                        ForEach($travelers) { $traveler in
                            VStack(alignment: .leading) {
                                Text("Traveler \((travelers.firstIndex(where: { $0.id == traveler.id }) ?? 0) + 1)").font(.headline)
                                TextField("First name", text: $traveler.first_name).textContentType(.givenName)
                                TextField("Last name", text: $traveler.last_name).textContentType(.familyName)
                                DatePicker("Date of birth", selection: $traveler.birthDate, in: ...Date(), displayedComponents: .date)
                            }.padding(.vertical, 4)
                        }
                    }.disabled(busy)
                    if let map {
                        Section("Choose your seats") {
                            Picker("Selecting for", selection: $activeTraveler) {
                                ForEach(travelers.indices, id: \.self) { index in
                                    Text("Traveler \(index + 1)\(travelers[index].seat_id.flatMap { id in map.seats.first(where: { $0.id == id })?.seat_number }.map { " · \($0)" } ?? "")").tag(index)
                                }
                            }.disabled(busy)
                            Label("Gray: occupied · Indigo: selected", systemImage: "info.circle").font(.caption).foregroundStyle(.secondary)
                            if let cabin = map.cabin {
                                // Horizontal scrolling keeps every seat at least 44 points wide,
                                // including wide-body cabins and larger accessibility text.
                                ScrollView(.horizontal) {
                                    VStack(alignment: .leading, spacing: 16) {
                                        ForEach(cabin.sections.indices, id: \.self) { sectionIndex in
                                            let section = cabin.sections[sectionIndex]
                                            Text(section.name).font(.headline)
                                            ForEach(section.rows.indices, id: \.self) { rowIndex in
                                                let row = section.rows[rowIndex]
                                                HStack(spacing: 14) {
                                                    Text("\(row.number)").font(.caption).frame(width: 26)
                                                    ForEach(row.blocks.indices, id: \.self) { blockIndex in
                                                        HStack(spacing: 4) {
                                                            ForEach(row.blocks[blockIndex].indices, id: \.self) { seatIndex in
                                                                if let seat = row.blocks[blockIndex][seatIndex] { seatButton(seat) }
                                                                else { Color.clear.frame(width: 48, height: 48) }
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }.padding(.vertical, 8)
                                }
                            } else {
                                LazyVGrid(columns: [GridItem(.adaptive(minimum: 64))]) { ForEach(map.seats) { seatButton($0) } }
                            }
                        }
                        Section("Review") {
                            ForEach(travelers.indices, id: \.self) { index in
                                if let seat = map.seats.first(where: { $0.id == travelers[index].seat_id }) {
                                    LabeledContent("Traveler \(index + 1) · \(seat.seat_number)", value: money(seat.fare_cents))
                                }
                            }
                            LabeledContent("Total", value: money(total)).bold()
                            Text("Demo booking. Payment is simulated; no card is charged.").font(.caption).foregroundStyle(.secondary)
                            Button("Confirm booking · \(money(total))") { confirmPayment = true }
                                .disabled(busy || travelers.contains(where: { $0.seat_id == nil || $0.first_name.trimmingCharacters(in: .whitespaces).isEmpty || $0.last_name.trimmingCharacters(in: .whitespaces).isEmpty }))
                            Button("Refresh seat availability") { Task { await loadSeats(clearSelections: true) } }.disabled(busy)
                        }
                    }
                    if busy { ProgressView("Please wait…") }
                    if let error { ErrorNotice(message: error) }
                    if map == nil && !busy { Button("Load seat map") { Task { await loadSeats(clearSelections: true) } } }
                }
                .navigationTitle("Book your flight")
                .confirmationDialog("Complete simulated booking for \(money(total))?", isPresented: $confirmPayment, titleVisibility: .visible) {
                    Button("Confirm simulated payment") { Task { await book() } }
                    Button("Keep reviewing", role: .cancel) { }
                }
            }
        }
        .task(id: api.user?.id) {
            if let user = api.user, map == nil {
                travelers[0].first_name = user.first_name
                travelers[0].last_name = user.last_name
                await loadSeats(clearSelections: true)
            }
        }
    }
    private var total: Int {
        travelers.reduce(0) { sum, traveler in sum + (map?.seats.first(where: { $0.id == traveler.seat_id })?.fare_cents ?? 0) }
    }
    private func seatButton(_ seat: Seat) -> some View {
        let owner = travelers.firstIndex(where: { $0.seat_id == seat.id })
        return Button {
            if owner == activeTraveler { travelers[activeTraveler].seat_id = nil }
            else if owner == nil { travelers[activeTraveler].seat_id = seat.id }
        } label: {
            Text(seat.seat_number).font(.caption.bold()).frame(width: 48, height: 48)
                .foregroundStyle(owner != nil ? Color.white : seat.occupied == 1 ? Color.secondary : Color.indigo)
                .background(owner != nil ? Color.indigo : seat.occupied == 1 ? Color.gray.opacity(0.18) : Color.indigo.opacity(0.1), in: RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
        .disabled(busy || seat.occupied == 1 || (owner != nil && owner != activeTraveler))
        .accessibilityLabel("Seat \(seat.seat_number), \(seat.cabin_name), \(money(seat.fare_cents)), \(seat.occupied == 1 ? "occupied" : owner.map { "selected for traveler \($0 + 1)" } ?? "available")")
    }
    private func loadSeats(clearSelections: Bool) async {
        busy = true; error = nil
        defer { busy = false }
        do {
            map = try await api.request("flights/\(flight.id)/seats")
            if clearSelections { for index in travelers.indices { travelers[index].seat_id = nil } }
        } catch { self.error = error.localizedDescription }
    }
    private func book() async {
        guard let map else { return }
        busy = true; error = nil
        defer { busy = false }
        do {
            let encoded = String(data: try JSONEncoder().encode(travelers), encoding: .utf8)!
            let receipt: BookingReceipt = try await api.request("flights/\(flight.id)/book", fields: [
                "booking_token": map.booking_token, "fare_quote": map.fare_quote, "passengers": encoded])
            confirmation = receipt.reference
        } catch {
            self.error = error.localizedDescription
            // Keep the quote and token for safe retries after an uncertain network
            // result; Refresh explicitly starts a new seat selection and quote.
        }
    }
}

struct TripsView: View {
    @EnvironmentObject private var api: AirlineAPI
    @ViewState private var bookings: [Booking] = []
    @ViewState private var loading = false
    @ViewState private var error: String?
    var body: some View {
        Group {
            if api.user == nil { AccountView() }
            else {
                List {
                    if loading { ProgressView("Loading your trips…") }
                    if let error { ErrorNotice(message: error); Button("Try again") { Task { await load() } } }
                    if !loading && bookings.isEmpty && error == nil {
                        ContentUnavailableView("Your next journey awaits", systemImage: "ticket", description: Text("Bookings you make with your account appear here."))
                    }
                    ForEach(bookings) { booking in
                        NavigationLink { BookingDetailView(reference: booking.reference) } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("\(booking.origin) → \(booking.destination)").font(.title3.bold())
                                Text("\(booking.flight_no) · \(flightDate(booking.departure))").font(.subheadline)
                                Text("\(booking.reference) · \(booking.status.capitalized)").font(.caption).foregroundStyle(.secondary)
                            }.padding(.vertical, 6)
                        }
                    }
                }.navigationTitle("My trips")
                    .task { await load() }
                    .refreshable { await load() }
            }
        }.onChange(of: api.user?.id) { bookings = [] }
    }
    private func load() async {
        loading = true; error = nil
        defer { loading = false }
        do { let response: BookingsResponse = try await api.request("bookings"); bookings = response.bookings }
        catch { self.error = error.localizedDescription }
    }
}
struct BookingDetailView: View {
    let reference: String
    @EnvironmentObject private var api: AirlineAPI
    @ViewState private var detail: BookingDetail?
    @ViewState private var error: String?
    @ViewState private var busy = false
    @ViewState private var confirmCancel = false
    var body: some View {
        List {
            if busy { ProgressView("Loading…") }
            if let error { ErrorNotice(message: error); Button("Reload booking") { Task { await load() } } }
            if let detail {
                Section("Confirmation") {
                    Label(detail.booking.status == "cancelled" ? "Booking cancelled" : "You're booked", systemImage: detail.booking.status == "cancelled" ? "xmark.circle" : "checkmark.circle.fill").font(.title2.bold())
                    Text(reference).font(.headline.monospaced()).textSelection(.enabled)
                    Text("\(detail.booking.origin) → \(detail.booking.destination)").font(.largeTitle.bold())
                    Text("\(detail.booking.flight_no) · \(flightDate(detail.booking.departure))")
                    Text("\(flightTime(detail.booking.departure)) – \(flightTime(detail.booking.arrival))")
                }
                Section("Passengers") {
                    ForEach(detail.passengers.indices, id: \.self) { index in
                        let passenger = detail.passengers[index]
                        VStack(alignment: .leading, spacing: 4) {
                            Text("\(passenger.first_name) \(passenger.last_name)").bold()
                            Text("Seat \(passenger.seat_number) · \(passenger.cabin_name ?? "Cabin")").foregroundStyle(.secondary)
                        }
                    }
                }
                Section("Payment") {
                    LabeledContent("Total", value: money(detail.booking.total_cents))
                    Text(detail.booking.status == "cancelled" ? "Simulated refund" : "Simulated payment · No card charged").font(.caption)
                }
                if detail.can_cancel {
                    Button("Cancel booking", role: .destructive) { confirmCancel = true }.disabled(busy)
                }
            }
        }.navigationTitle("Booking")
            .task { await load() }
            .refreshable { await load() }
            .confirmationDialog("Cancel this booking and release its seats?", isPresented: $confirmCancel, titleVisibility: .visible) {
                Button("Cancel booking", role: .destructive) { Task { await cancel() } }
                Button("Keep booking", role: .cancel) { }
            }
    }
    private func load() async {
        busy = true; error = nil
        defer { busy = false }
        do { detail = try await api.request("bookings/\(reference)") }
        catch { self.error = error.localizedDescription }
    }
    private func cancel() async {
        busy = true; error = nil
        do {
            let _: Acknowledgment = try await api.request("bookings/\(reference)/cancel", fields: ["confirm_cancel": "yes"])
            await load()
        } catch { self.error = error.localizedDescription }
        busy = false
    }
}
