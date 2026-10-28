import SwiftUI

struct AccountView: View {
    @EnvironmentObject private var api: AirlineAPI
    @ViewState private var email = ""
    @ViewState private var password = ""
    @ViewState private var firstName = ""
    @ViewState private var lastName = ""
    @ViewState private var confirmPassword = ""
    @ViewState private var registering = false
    @ViewState private var busy = false
    @ViewState private var error: String?
    @ViewState private var serverAddress = ""
    @ViewState private var message: String?
    var body: some View {
        Form {
            if let user = api.user {
                Section("Your account") {
                    Label("\(user.first_name) \(user.last_name)", systemImage: "person.crop.circle.fill").font(.headline)
                    Text(user.email)
                    Button("Log out", role: .destructive) { Task { await logout() } }.disabled(busy)
                }
            } else {
                Section {
                    Text("Welcome aboard.").font(.largeTitle.bold())
                    Text("Use your Northstar Air website account to book flights and manage your trips.").foregroundStyle(.secondary)
                }
                Section(registering ? "Create an account" : "Log in") {
                    if registering {
                        TextField("First name", text: $firstName).textContentType(.givenName)
                        TextField("Last name", text: $lastName).textContentType(.familyName)
                    }
                    TextField("Email", text: $email).textContentType(.emailAddress).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField("Password", text: $password).textContentType(registering ? .newPassword : .password)
                    if registering { SecureField("Confirm password", text: $confirmPassword).textContentType(.newPassword) }
                    Button(registering ? "Create account" : "Log in") { Task { await submit() } }
                        .disabled(busy || !api.ready || email.isEmpty || password.isEmpty)
                    Button(registering ? "Already have an account? Log in" : "Create an account") {
                        registering.toggle(); error = nil; message = nil
                    }.disabled(busy)
                }
            }
            if busy { ProgressView("Please wait…") }
            if let error { ErrorNotice(message: error) }
            if let message { Text(message).foregroundStyle(.green) }
            Section("Server connection") {
                TextField("Server address", text: $serverAddress).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Connect") { Task { await saveServer() } }.disabled(busy)
                if api.ready { Label("Connected", systemImage: "checkmark.circle").foregroundStyle(.green) }
                if let connectionError = api.connectionError { ErrorNotice(message: connectionError) }
                Text("Simulator: http://localhost:3001. For a physical iPhone, use your Mac’s .local hostname on the same Wi-Fi. Changing servers signs you out.").font(.caption).foregroundStyle(.secondary)
            }
            Section {
                Text("Northstar Air · Flight booking demo\nPayments are simulated.").font(.caption).foregroundStyle(.secondary)
            }
        }.navigationTitle("Account")
            .onAppear { serverAddress = api.baseAddress }
    }
    private func submit() async {
        busy = true; error = nil; message = nil
        defer { busy = false }
        do {
            if registering {
                let _: Acknowledgment = try await api.request("register", fields: ["first_name": firstName, "last_name": lastName,
                    "email": email, "password": password, "confirm_password": confirmPassword])
                registering = false
                message = "Account created. Log in to continue."
                password = ""; confirmPassword = ""
            } else { try await api.login(email: email, password: password); password = "" }
        } catch { self.error = error.localizedDescription }
    }
    private func logout() async {
        busy = true; error = nil
        defer { busy = false }
        do { try await api.logout() } catch { self.error = error.localizedDescription }
    }
    private func saveServer() async {
        busy = true; error = nil; message = nil
        defer { busy = false }
        do { try await api.setServer(serverAddress) } catch { self.error = error.localizedDescription }
    }
}
