import MapKit
import SwiftUI

@main
struct TunisieImmobilierApp: App {
    var body: some Scene {
        WindowGroup {
            TabView {
                NavigationStack { SearchView() }
                    .tabItem { Label("Recherche", systemImage: "magnifyingglass") }
                NavigationStack { DepositView() }
                    .tabItem { Label("Déposer", systemImage: "plus.circle") }
            }
            .tint(Color(red: 0.06, green: 0.36, blue: 0.31))
        }
    }
}

private func currency(_ millimes: Int) -> String {
    (Decimal(millimes) / 1000).formatted(.currency(code: "TND"))
}

func loadCommunes(api: API) async throws -> [Commune] {
    var all: [Commune] = []
    var cursor: String?
    repeat {
        let page = try await api.communes(cursor: cursor)
        all += page.items
        cursor = page.nextCursor
    } while cursor != nil
    return all
}

struct SearchView: View {
    private let api = API()
    @State private var category: Category?
    @State private var commune: String?
    @State private var communes: [Commune] = []
    @State private var listings: [Listing] = []
    @State private var nextCursor: String?
    @State private var searchId: String?
    @State private var busy = false
    @State private var loaded = false
    @State private var error: String?

    var body: some View {
        List {
            Section("Filtres") {
                Picker("Catégorie", selection: $category) {
                    Text("Toutes").tag(nil as Category?)
                    ForEach(Category.allCases) { item in
                        Text(item.name).tag(Optional(item))
                    }
                }
                Picker("Commune", selection: $commune) {
                    Text("Toutes").tag(nil as String?)
                    ForEach(communes) { item in
                        Text(item.name).tag(Optional(item.id))
                    }
                }
                Button("Rechercher") { Task { await load(reset: true, explicit: true) } }
            }
            .disabled(busy)

            Section("Annonces") {
                if busy { ProgressView() }
                if let error { Text(error).foregroundStyle(.red) }
                if loaded && listings.isEmpty && error == nil && !busy {
                    Text("Aucune annonce ne correspond à ces filtres.")
                        .foregroundStyle(.secondary)
                }
                ForEach(listings) { listing in
                    NavigationLink {
                        ListingView(id: listing.id, searchId: searchId)
                    } label: {
                        VStack(alignment: .leading, spacing: 5) {
                            Text(listing.title).font(.headline)
                            Text(listing.category.name + " · " + listing.commune.name)
                                .foregroundStyle(.secondary)
                            Text(currency(listing.priceMillimes)).bold()
                        }
                        .padding(.vertical, 4)
                    }
                }
                if nextCursor != nil {
                    Button("Afficher plus") { Task { await load(reset: false) } }
                        .disabled(busy)
                }
            }
        }
        .navigationTitle("Tunisie Immobilier")
        .task {
            if !loaded { await load(reset: true) }
        }
        .refreshable { await load(reset: true) }
        .onChange(of: category) { _, _ in nextCursor = nil }
        .onChange(of: commune) { _, _ in nextCursor = nil }
    }

    private func load(reset: Bool, explicit: Bool = false) async {
        guard !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        let measuredId = reset
            ? (explicit ? UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "") : nil)
            : searchId
        do {
            if communes.isEmpty { communes = try await loadCommunes(api: api) }
            let page = try await api.listings(category: category, commune: commune, cursor: reset ? nil : nextCursor, searchId: measuredId)
            listings = reset ? page.items : listings + page.items
            nextCursor = page.nextCursor
            searchId = measuredId
            loaded = true
        } catch {
            if reset {
                listings = []
                nextCursor = nil
            }
            self.error = error.localizedDescription
        }
    }
}

struct ListingView: View {
    let id: String
    let searchId: String?
    @State private var listing: Listing?
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        Group {
            if let listing {
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        Text(listing.category.name).foregroundStyle(.secondary)
                        Text(listing.title).font(.largeTitle.bold())
                        Text(currency(listing.priceMillimes)).font(.title2.bold())
                        if let path = listing.photos?.first,
                           let url = API().publicPhotoURL(path: path) {
                            AsyncImage(url: url) { phase in
                                switch phase {
                                case .empty:
                                    ProgressView("Chargement de la photo")
                                case .success(let image):
                                    image.resizable().scaledToFit()
                                        .frame(maxHeight: 360)
                                        .clipShape(RoundedRectangle(cornerRadius: 16))
                                        .accessibilityLabel("Photo de couverture")
                                case .failure:
                                    Text("Photo indisponible").foregroundStyle(.secondary)
                                @unknown default:
                                    EmptyView()
                                }
                            }
                        }
                        if let description = listing.description { Text(description) }
                        if let attributes = listing.attributes { details(attributes) }
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Localisation approximative").font(.headline)
                            Text(listing.commune.name + " · " + listing.commune.governorate)
                            if let location = listing.map {
                                let center = CLLocationCoordinate2D(latitude: location.latitude, longitude: location.longitude)
                                Map(initialPosition: .region(MKCoordinateRegion(
                                    center: center,
                                    span: MKCoordinateSpan(latitudeDelta: 0.10, longitudeDelta: 0.10)
                                ))) {
                                    Marker(listing.commune.name, coordinate: center)
                                }
                                .frame(height: 230)
                                .clipShape(RoundedRectangle(cornerRadius: 16))
                            } else {
                                Text("Carte indisponible").foregroundStyle(.secondary)
                            }
                        }
                    }
                    .padding()
                    .frame(maxWidth: 650, alignment: .leading)
                }
            } else if let error {
                ContentUnavailableView {
                    Label("Fiche indisponible", systemImage: "exclamationmark.circle")
                } description: {
                    Text(error)
                } actions: {
                    Button("Réessayer") { Task { await load() } }.disabled(busy)
                }
            } else {
                ProgressView()
            }
        }
        .navigationTitle("Annonce")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    @ViewBuilder private func details(_ attributes: ListingAttributes) -> some View {
        if let area = attributes.areaM2 { LabeledContent("Surface", value: area.formatted() + " m²") }
        if let usage = attributes.usage { LabeledContent("Usage", value: usage) }
        if let value = attributes.buildability { LabeledContent("Constructible", value: value.name) }
        if let type = attributes.farmingType { LabeledContent("Exploitation", value: type) }
        if let value = attributes.irrigation { LabeledContent("Irrigation", value: value.name) }
        if let rooms = attributes.rooms { LabeledContent("Chambres", value: rooms.formatted()) }
        if let capacity = attributes.guestCapacity { LabeledContent("Capacité", value: capacity.formatted()) }
        if let amenities = attributes.amenities, !amenities.isEmpty {
            LabeledContent("Équipements", value: amenities.joined(separator: ", "))
        }
    }

    private func load() async {
        guard !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            listing = try await API().listing(id: id, searchId: searchId)
        } catch {
            self.error = error.localizedDescription
        }
    }
}
