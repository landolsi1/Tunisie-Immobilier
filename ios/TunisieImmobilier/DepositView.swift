import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct DepositView: View {
    private enum Stage {
        case details, code, review, submitted
    }

    private let api = API()
    @State private var stage = Stage.details
    @State private var category = Category.land
    @State private var communes: [Commune] = []
    @State private var commune = ""
    @State private var title = ""
    @State private var description = ""
    @State private var price = ""
    @State private var area = ""
    @State private var useHectares = false
    @State private var usage = ""
    @State private var buildability = KnownValue.unknown
    @State private var farmingType = ""
    @State private var irrigation = KnownValue.unknown
    @State private var rooms = ""
    @State private var capacity = ""
    @State private var amenities = ""
    @State private var phone = ""
    @State private var code = ""
    @State private var draftID: String?
    @State private var showingPhotoPicker = false
    @State private var pendingPhoto: PhotoUpdate?
    @State private var coverPreview: UIImage?
    @State private var challenge: SMSChallenge?
    @State private var nextSendAt: Date?
    @State private var busy = false
    @State private var error: String?
    @State private var communeError: String?

    var body: some View {
        Form {
            switch stage {
            case .details:
                details
            case .code:
                Section("Vérification SMS") {
                    if let challenge { Text("Code demandé au \(challenge.maskedPhone)") }
                    Text("Code de démonstration disponible dans le simulateur SMS : 123456")
                        .foregroundStyle(.secondary)
                    TextField("Code à six chiffres", text: $code)
                        .keyboardType(.numberPad)
                        .textContentType(.oneTimeCode)
                        .accessibilityIdentifier("deposit-code")
                    Button("Vérifier") { perform(verify) }
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        Button("Renvoyer le code") { perform(sendCode) }
                            .disabled(nextSendAt.map { $0 > context.date } ?? false)
                    }
                    Button("Modifier le numéro") {
                        code = ""
                        error = nil
                        stage = .details
                    }
                }
            case .review:
                Section("Aperçu") {
                    LabeledContent("Catégorie", value: category.name)
                    Text(title).font(.headline)
                    Text(description)
                    photoPreview
                    LabeledContent("Prix", value: price + " TND")
                    LabeledContent("Commune", value: communes.first(where: { $0.id == commune })?.name ?? commune)
                    if let challenge {
                        Label("Numéro vérifié · \(challenge.maskedPhone)", systemImage: "checkmark.seal")
                    }
                    Button("Soumettre à la modération") { perform(submit) }
                    Button("Modifier les détails") {
                        error = nil
                        stage = .details
                    }
                }
            case .submitted:
                Section {
                    Label("Annonce en modération", systemImage: "clock")
                    Text("La fiche sera visible après approbation.")
                    Button("Créer une autre annonce") { reset() }
                }
            }
            if busy { ProgressView() }
            if let error { Text(error).foregroundStyle(.red) }
        }
        .scrollDismissesKeyboard(.interactively)
        .disabled(busy)
        .navigationTitle("Déposer une annonce")
        .fileImporter(isPresented: $showingPhotoPicker, allowedContentTypes: [.jpeg, .png]) { result in
            do {
                try loadPhoto(at: result.get())
                error = nil
            } catch {
                self.error = error.localizedDescription
            }
        }
        .task {
            if communes.isEmpty { await loadLocations() }
        }
    }

    @ViewBuilder private var details: some View {
        Section("Annonce") {
            Picker("Catégorie", selection: $category) {
                ForEach(Category.allCases) { item in Text(item.name).tag(item) }
            }
            TextField("Titre", text: $title)
                .accessibilityIdentifier("deposit-title")
            TextField("Description", text: $description, axis: .vertical)
                .accessibilityIdentifier("deposit-description")
            TextField("Prix en dinars", text: $price).keyboardType(.decimalPad)
                .accessibilityIdentifier("deposit-price")
            Picker("Commune", selection: $commune) {
                Text("Sélectionner").tag("")
                ForEach(communes) { item in Text(item.name).tag(item.id) }
            }
            .accessibilityIdentifier("deposit-commune")
            if let communeError {
                Text(communeError).foregroundStyle(.red)
                Button("Recharger les communes") { perform(loadLocations) }
            }
        }
        Section("Caractéristiques") {
            switch category {
            case .land:
                TextField("Surface en m²", text: $area).keyboardType(.decimalPad)
                .accessibilityIdentifier("deposit-area")
                TextField("Usage", text: $usage)
                .accessibilityIdentifier("deposit-usage")
                valuePicker("Constructible", value: $buildability)
            case .agriculturalLand:
                Toggle("Saisir en hectares", isOn: $useHectares)
                TextField(useHectares ? "Surface en hectares" : "Surface en m²", text: $area)
                    .keyboardType(.decimalPad)
                TextField("Type d’exploitation", text: $farmingType)
                valuePicker("Irrigation", value: $irrigation)
            case .guesthouse:
                TextField("Nombre de chambres", text: $rooms).keyboardType(.numberPad)
                TextField("Capacité d’accueil", text: $capacity).keyboardType(.numberPad)
                TextField("Équipements séparés par des virgules", text: $amenities)
            }
        }
        Section("Photo de couverture") {
            photoPreview
            Button(coverPreview == nil ? "Choisir une photo JPEG ou PNG" : "Changer la photo") {
                showingPhotoPicker = true
            }
            Text("Facultative, 2 Mio maximum.")
                .foregroundStyle(.secondary)
            if coverPreview != nil {
                Button("Retirer la photo", role: .destructive) {
                    coverPreview = nil
                    pendingPhoto = .remove
                }
            }
        }
        Section("Téléphone") {
            HStack {
                Text("+216")
                TextField("8 chiffres", text: $phone)
                    .keyboardType(.phonePad)
                    .textContentType(.telephoneNumber)
                .accessibilityIdentifier("deposit-phone")
            }
            Button("Recevoir le code") { perform(prepare) }
        }
    }

    @ViewBuilder private var photoPreview: some View {
        if let coverPreview {
            Image(uiImage: coverPreview)
                .resizable()
                .scaledToFit()
                .frame(maxHeight: 240)
                .accessibilityLabel("Aperçu de la photo de couverture")
        }
    }

    private func loadPhoto(at url: URL) throws {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let maxBytes = 2 * 1024 * 1024
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        let bytes = try file.read(upToCount: maxBytes + 1) ?? Data()
        guard bytes.count <= maxBytes else {
            throw FormError("La photo dépasse 2 Mio.")
        }
        let isJPEG = bytes.starts(with: [0xff, 0xd8, 0xff])
        let isPNG = bytes.starts(with: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        guard (isJPEG || isPNG), let image = UIImage(data: bytes) else {
            throw FormError("Choisis un fichier JPEG ou PNG lisible.")
        }
        coverPreview = image
        pendingPhoto = .replace(bytes)
    }

    private func valuePicker(_ label: String, value: Binding<KnownValue>) -> some View {
        Picker(label, selection: value) {
            ForEach(KnownValue.allCases) { item in Text(item.name).tag(item) }
        }
    }

    private func perform(_ action: @escaping () async throws -> Void) {
        guard !busy else { return }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do { try await action() }
            catch { self.error = error.localizedDescription }
        }
    }

    private func loadLocations() async {
        do {
            communes = try await loadCommunes(api: api)
            communeError = nil
        } catch {
            communeError = error.localizedDescription
        }
    }

    private func prepare() async throws {
        let listing = try input()
        let number = cleaned(phone).filter { !$0.isWhitespace }
        guard number.count == 8 && number.allSatisfy({ "0123456789".contains($0) }) else {
            throw FormError("Saisis les huit chiffres du numéro tunisien.")
        }
        let current: APIResponse<Draft>
        if let draftID {
            current = try await api.draft(draftID)
        } else {
            current = try await api.create(category)
            draftID = current.value.id
        }
        let id = current.value.id
        let updated = try await api.update(id, input: listing, etag: current.requireETag())
        pendingPhoto = nil
        _ = try await api.setPhone(id, phone: "+216" + number, etag: updated.requireETag())
        try await sendCode()
    }

    private func sendCode() async throws {
        guard let draftID else { throw FormError("Crée d’abord un brouillon.") }
        let current = try await api.draft(draftID)
        let result = try await api.sendCode(draftID, etag: current.requireETag())
        challenge = result.value
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions.insert(.withFractionalSeconds)
        nextSendAt = formatter.date(from: result.value.resendAt)
            ?? ISO8601DateFormatter().date(from: result.value.resendAt)
        code = ""
        stage = .code
    }

    private func verify() async throws {
        guard let draftID, let challenge else { throw FormError("Demande un nouveau code.") }
        let pin = cleaned(code)
        guard pin.count == 6 && pin.allSatisfy({ "0123456789".contains($0) }) else {
            throw FormError("Saisis le code à six chiffres.")
        }
        let current = try await api.draft(draftID)
        _ = try await api.verifyCode(draftID, challenge: challenge.challengeId, code: pin, etag: current.requireETag())
        stage = .review
    }

    private func submit() async throws {
        guard let draftID else { throw FormError("Crée d’abord un brouillon.") }
        let current = try await api.draft(draftID)
        if current.value.status != "pending" {
            _ = try await api.submit(draftID, etag: current.requireETag())
        }
        stage = .submitted
    }

    private func input() throws -> ListingInput {
        guard !cleaned(title).isEmpty, !cleaned(description).isEmpty, !commune.isEmpty else {
            throw FormError("Renseigne le titre, la description et la commune.")
        }
        guard let amount = decimal(price),
              amount > 0,
              let millimes = Int(NSDecimalNumber(decimal: amount * 1000).stringValue) else {
            throw FormError("Saisis un prix positif avec au plus trois décimales.")
        }
        let attributes: ListingAttributes
        switch category {
        case .land:
            guard let surface = decimal(area), surface > 0, !cleaned(usage).isEmpty else {
                throw FormError("Renseigne la surface et l’usage.")
            }
            attributes = ListingAttributes(areaM2: surface, usage: cleaned(usage), buildability: buildability)
        case .agriculturalLand:
            guard let surface = decimal(area), surface > 0, !cleaned(farmingType).isEmpty else {
                throw FormError("Renseigne la surface et le type d’exploitation.")
            }
            attributes = ListingAttributes(areaM2: useHectares ? surface * 10_000 : surface, farmingType: cleaned(farmingType), irrigation: irrigation)
        case .guesthouse:
            guard let roomCount = Int(rooms), roomCount > 0, let guestCount = Int(capacity), guestCount > 0 else {
                throw FormError("Saisis le nombre de chambres et la capacité d’accueil.")
            }
            let values = amenities.split(separator: ",").map { cleaned(String($0)) }.filter { !$0.isEmpty }
            attributes = ListingAttributes(rooms: roomCount, guestCapacity: guestCount, amenities: Array(Set(values)).sorted())
        }
        return ListingInput(
            category: category, title: cleaned(title), description: cleaned(description),
            priceMillimes: millimes, communeId: commune, attributes: attributes, photo: pendingPhoto
        )
    }

    private func cleaned(_ value: String) -> String {
        value.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func decimal(_ value: String) -> Decimal? {
        let normalized = cleaned(value).replacingOccurrences(of: ",", with: ".")
        guard normalized.range(of: #"^[0-9]+(\.[0-9]+)?$"#, options: .regularExpression) != nil else { return nil }
        return Decimal(string: normalized, locale: Locale(identifier: "en_US_POSIX"))
    }

    private func reset() {
        stage = .details
        category = .land
        commune = ""
        title = ""
        description = ""
        price = ""
        area = ""
        useHectares = false
        usage = ""
        buildability = .unknown
        farmingType = ""
        irrigation = .unknown
        rooms = ""
        capacity = ""
        amenities = ""
        phone = ""
        code = ""
        draftID = nil
        coverPreview = nil
        pendingPhoto = nil
        challenge = nil
        nextSendAt = nil
        error = nil
    }
}

private struct FormError: LocalizedError {
    let value: String
    init(_ value: String) { self.value = value }
    var errorDescription: String? { value }
}
