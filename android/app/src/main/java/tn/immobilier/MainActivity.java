package tn.immobilier;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.math.BigDecimal;
import java.text.NumberFormat;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.FormatStyle;
import java.util.function.Consumer;
import java.util.UUID;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int PICK_COVER = 1;
    private static final String[] CATEGORIES = {"land", "agricultural_land", "guesthouse"};
    private static final String[] LABELS = {"Terrain", "Terrain agricole", "Maison d’hôtes"};
    private static final String[] CHOICES = {"yes", "no", "unknown"};
    private static final String[] CHOICE_LABELS = {"Oui", "Non", "Inconnu"};
    private static final DateTimeFormatter HISTORY_TIME = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
        .withLocale(Locale.FRANCE).withZone(ZoneId.of("Africa/Tunis"));

    private final Api api = new Api();
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final ArrayList<JSONObject> communes = new ArrayList<>();
    private LinearLayout content;
    private ScrollView scroll;
    private LinearLayout searchPage;
    private Runnable backAction;
    private TextView status;
    private String draftId;
    private String etag;
    private String challengeId;
    private String draftCategory;
    private String draftPhone;
    private boolean busy;
    private ImageView draftCover;
    private TextView draftCoverStatus;
    private byte[] selectedCover;
    private boolean removeCover;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        draftId = getPreferences(MODE_PRIVATE).getString("activeDraftId", null);
        showSearch();
        loadCommunes();
    }

    private void rememberDraft(String id) {
        draftId = id;
        SharedPreferences.Editor editor = getPreferences(MODE_PRIVATE).edit();
        if (id == null) editor.remove("activeDraftId");
        else editor.putString("activeDraftId", id);
        editor.apply();
    }

    @Override public void onBackPressed() {
        if (busy) return;
        if (backAction != null) {
            backAction.run();
        } else if (content == searchPage) {
            super.onBackPressed();
        } else {
            showSearch();
        }
    }

    @Override protected void onDestroy() {
        executor.shutdownNow();
        super.onDestroy();
    }

    private void loadCommunes() {
        run(() -> api.call("GET", "/communes", null, null).body.getJSONArray("items"), items -> {
            communes.clear();
            for (int i = 0; i < items.length(); i++) {
                communes.add(items.optJSONObject(i));
            }
            showSearch();
            loadResults("", "", null, null, null);
        });
    }

    private void showSearch() {
        screen("Tunisie Immobilier");
        searchPage = content;
        String[] searchCategories = {"Toutes les catégories", LABELS[0], LABELS[1], LABELS[2]};
        Spinner categories = select("Catégorie", searchCategories);
        Spinner locality = select("Commune", communeNames(true));
        Button search = button("Rechercher", () -> {
            if (communes.isEmpty()) {
                loadCommunes();
                return;
            }
            int position = categories.getSelectedItemPosition();
            String category = position == 0 ? "" : CATEGORIES[position - 1];
            int selection = locality.getSelectedItemPosition();
            String commune = selection == 0 ? "" : communes.get(selection - 1).optString("id");
            loadResults(category, commune, null, null, UUID.randomUUID().toString().replace("-", ""));
        });
        if (communes.isEmpty()) {
            search.setText("Charger les communes");
        }
        button(draftId == null ? "Déposer une annonce" : "Reprendre le dépôt", this::openDeposit);
        button("Mes annonces", this::showOwnerListings);
        addStatus();
        LinearLayout results = new LinearLayout(this);
        results.setOrientation(LinearLayout.VERTICAL);
        results.setTag("results");
        content.addView(results);
    }

    private void showOwnerListings() {
        screen("Mes annonces");
        backAction = this::showSearch;
        button("Retour à la recherche", backAction);
        addStatus();
        loadOwnerPage("/me/listings", null, null, "Aucune annonce pour le moment.", listing ->
            button(listingTitle(listing) + "\n" + listingStatus(listing.optString("status")), () -> showOwnerHistory(listing)));
    }

    private void showOwnerHistory(JSONObject listing) {
        screen(listingTitle(listing));
        backAction = this::showOwnerListings;
        button("Retour à mes annonces", backAction);
        String state = listing.optString("status");
        text(content, listingStatus(state), 18);
        if (editableListing(state)) {
            String label = "refused".equals(state) ? "Corriger cette annonce" : "Reprendre cette annonce";
            button(label, () -> openExistingDraft(listing.optString("id"), false));
        }
        text(content, "Historique", 20).setAccessibilityHeading(true);
        addStatus();
        String path = "/me/listings/" + Uri.encode(listing.optString("id")) + "/transitions";
        loadOwnerPage(path, null, null, "Aucun changement d’état enregistré.", entry -> {
            String date = HISTORY_TIME.format(Instant.parse(entry.optString("occurredAt")));
            String transition = listingStatus(entry.optString("oldStatus")) + " → " + listingStatus(entry.optString("newStatus"));
            text(content, date + " · " + transition, 16);
            String reason = entry.isNull("reason") ? "" : entry.optString("reason");
            if (!reason.isEmpty()) {
                if ("SMS_PROOF_EXPIRED".equals(reason)) reason = "La vérification SMS a expiré pendant la modération.";
                else if ("PHONE_CHANGED".equals(reason)) reason = "Le numéro de téléphone a changé.";
                text(content, "Motif : " + reason, 16);
            }
        });
    }

    private void loadOwnerPage(String path, String cursor, Button more, String empty, Consumer<JSONObject> render) {
        String query = cursor == null ? "" : "?cursor=" + Uri.encode(cursor);
        run(() -> api.call("GET", path + query, null, null).body, page -> {
            if (more != null) content.removeView(more);
            JSONArray items = page.optJSONArray("items");
            if (items == null || items.length() == 0) {
                if (cursor == null) text(content, empty, 16);
                return;
            }
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item != null) render.accept(item);
            }
            if (!page.isNull("nextCursor")) {
                String next = page.optString("nextCursor");
                Button nextPage = new Button(this);
                nextPage.setAllCaps(false);
                nextPage.setText("Afficher la suite");
                nextPage.setOnClickListener(view -> loadOwnerPage(path, next, nextPage, empty, render));
                content.addView(nextPage);
            }
        });
    }

    private static String listingTitle(JSONObject listing) {
        String title = listing.optString("title");
        return title.isEmpty() ? "Annonce sans titre" : title;
    }

    private static String listingStatus(String status) {
        switch (status) {
            case "draft": return "Brouillon";
            case "pending": return "En modération";
            case "published": return "Publiée";
            case "refused": return "Refusée";
            case "withdrawn": return "Retirée";
            default: return "État inconnu";
        }
    }

    private void loadResults(String category, String commune, String cursor, Button more, String searchId) {
        LinearLayout results = content.findViewWithTag("results");
        Uri.Builder query = new Uri.Builder().appendQueryParameter("limit", "20");
        if (searchId != null) query.appendQueryParameter("searchId", searchId).appendQueryParameter("platform", "android");
        if (!category.isEmpty()) query.appendQueryParameter("category", category);
        if (!commune.isEmpty()) query.appendQueryParameter("communeId", commune);
        if (cursor != null) query.appendQueryParameter("cursor", cursor);

        run(() -> api.call("GET", "/listings" + query.build().toString(), null, null).body, body -> {
            if (more != null) results.removeView(more);
            if (cursor == null) results.removeAllViews();
            JSONArray items = body.optJSONArray("items");
            if (items == null || items.length() == 0) {
                if (cursor == null) text(results, "Aucune annonce pour ces filtres.", 16);
                return;
            }
            for (int index = 0; index < items.length(); index++) {
                JSONObject item = items.optJSONObject(index);
                if (item == null) continue;
                JSONObject place = item.optJSONObject("commune");
                String subtitle = price(item) + " · " + (place == null ? "" : place.optString("name"));
                Button listing = new Button(this);
                listing.setAllCaps(false);
                listing.setText(item.optString("title") + "\n" + subtitle);
                listing.setOnClickListener(view -> loadDetail(item.optString("id"), searchId));
                results.addView(listing);
            }
            if (!body.isNull("nextCursor")) {
                String next = body.optString("nextCursor");
                if (!next.isEmpty()) {
                    Button nextPage = new Button(this);
                    nextPage.setText("Plus de résultats");
                    nextPage.setOnClickListener(view -> loadResults(category, commune, next, nextPage, searchId));
                    results.addView(nextPage);
                }
            }
        });
    }

    private void loadDetail(String id, String searchId) {
        String query = searchId == null ? "" : new Uri.Builder().appendQueryParameter("searchId", searchId).build().toString();
        int position = scroll.getScrollY();
        run(() -> api.call("GET", "/listings/" + Uri.encode(id) + query, null, null).body, item -> {
            screen(item.optString("title"));
            button("Retour aux résultats", () -> {
                content = searchPage;
                scroll.removeAllViews();
                ((ViewGroup) content.getParent()).removeView(content);
                scroll.addView(content);
                status = content.findViewWithTag("status");
                scroll.post(() -> scroll.scrollTo(0, position));
            });
            text(content, categoryLabel(item.optString("category")) + " · " + price(item), 18);
            showCover(item);
            text(content, item.optString("description"), 16);
            showAttributes(item);
            JSONObject commune = item.optJSONObject("commune");
            String communeName = commune == null ? "" : commune.optString("name");
            text(content, "Localisation approximative", 18);
            text(content, communeName, 16);
            addStatus();
            JSONObject map = item.optJSONObject("map");
            if (map == null) {
                status.setText("Carte indisponible.");
            } else {
                button("Ouvrir la carte de la commune", () -> openMap(map, communeName));
            }
        });
    }

    private void showAttributes(JSONObject item) {
        JSONObject attributes = item.optJSONObject("attributes");
        if (attributes == null) return;
        switch (item.optString("category")) {
            case "land":
                text(content, attributes.optString("areaM2") + " m² · " + attributes.optString("usage"), 16);
                text(content, "Constructibilité · " + choiceLabel(attributes.optString("buildability")), 16);
                break;
            case "agricultural_land":
                text(content, attributes.optString("areaM2") + " m² · " + attributes.optString("farmingType"), 16);
                text(content, "Irrigation · " + choiceLabel(attributes.optString("irrigation")), 16);
                break;
            case "guesthouse":
                text(content, attributes.optString("rooms") + " chambres · "
                    + attributes.optString("guestCapacity") + " personnes", 16);
                JSONArray amenities = attributes.optJSONArray("amenities");
                if (amenities != null && amenities.length() > 0) {
                    ArrayList<String> equipment = new ArrayList<>();
                    for (int i = 0; i < amenities.length(); i++) equipment.add(amenities.optString(i));
                    text(content, String.join(", ", equipment), 16);
                }
                break;
        }
    }

    private void openMap(JSONObject map, String communeName) {
        double latitude = map.optDouble("latitude");
        double longitude = map.optDouble("longitude");
        if (!Double.isFinite(latitude) || !Double.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
            status.setText("Carte indisponible. Commune · " + communeName);
            return;
        }
        String point = latitude + "," + longitude;
        Uri uri = Uri.parse("geo:" + point + "?q=" + Uri.encode(point + "(" + communeName + ")"));
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException error) {
            status.setText("Aucune application de cartographie disponible. Commune · " + communeName);
        }
    }

    private void openDeposit() {
        if (communes.isEmpty()) {
            status.setText("Charge les communes avant de commencer.");
            return;
        }
        if (draftId != null) {
            openExistingDraft(draftId, true);
            return;
        }
        screen("Nouvelle annonce");
        button("Retour à la recherche", this::showSearch);
        Spinner category = select("Catégorie", LABELS);
        addStatus();
        button("Continuer", () -> {
            String selected = CATEGORIES[category.getSelectedItemPosition()];
            run(() -> api.call("POST", "/me/listings", new JSONObject().put("category", selected), null), result -> {
                rememberDraft(result.body.optString("id"));
                draftCategory = selected;
                etag = result.etag;
                showDetailsForm(result.body);
            });
        });
    }

    private static boolean editableListing(String state) {
        return "draft".equals(state) || "refused".equals(state) || "withdrawn".equals(state);
    }

    private void openExistingDraft(String id, boolean resumeFromSearch) {
        if (communes.isEmpty()) {
            status.setText("Charge les communes avant de reprendre cette annonce.");
            return;
        }
        run(() -> {
            try {
                return api.call("GET", "/me/listings/" + Uri.encode(id), null, null);
            } catch (Api.HttpError error) {
                if (error.status == 404) return null;
                throw error;
            }
        }, result -> {
            String state = result == null ? "" : result.body.optString("status");
            if (!editableListing(state)) {
                if (resumeFromSearch) {
                    rememberDraft(null);
                    draftPhone = null;
                    challengeId = null;
                    openDeposit();
                } else {
                    status.setText("Cette annonce a changé d’état. Retourne à tes annonces pour l’actualiser.");
                }
                return;
            }
            if (!id.equals(draftId)) {
                draftPhone = null;
                challengeId = null;
                rememberDraft(id);
            }
            etag = result.etag;
            draftCategory = result.body.optString("category");
            showDetailsForm(result.body);
        });
    }

    private void showDetailsForm(JSONObject existing) {
        screen("Détails · " + categoryLabel(draftCategory));
        button("Retour à la recherche", this::showSearch);
        if ("refused".equals(existing.optString("status")) && !existing.isNull("lastRefusalReason")) {
            text(content, "Motif du refus : " + existing.optString("lastRefusalReason"), 16);
        }
        EditText title = field("Titre", InputType.TYPE_CLASS_TEXT, existing.optString("title", ""));
        EditText description = field("Description", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE,
            existing.optString("description", ""));
        String price = existing.isNull("priceMillimes") ? "" :
            BigDecimal.valueOf(existing.optLong("priceMillimes"), 3).stripTrailingZeros().toPlainString();
        EditText amount = field("Prix en dinars", decimalInput(), price);
        Spinner commune = select("Commune", communeNames(false));
        JSONObject selectedCommune = existing.optJSONObject("commune");
        String currentCommune = selectedCommune == null ? existing.optString("communeId") : selectedCommune.optString("id");
        for (int i = 0; i < communes.size(); i++) {
            if (currentCommune.equals(communes.get(i).optString("id"))) commune.setSelection(i);
        }

        JSONObject saved = existing.optJSONObject("attributes");
        JSONObject previous = saved == null ? new JSONObject() : saved;
        boolean guesthouse = "guesthouse".equals(draftCategory);
        boolean farmland = "agricultural_land".equals(draftCategory);
        EditText primary = field(guesthouse ? "Nombre de chambres" : "Surface", guesthouse ?
            InputType.TYPE_CLASS_NUMBER : decimalInput(), previous.optString(guesthouse ? "rooms" : "areaM2", ""));
        Spinner unit = farmland ? select("Unité de surface", new String[]{"m²", "ha"}) : null;
        EditText secondary = field(guesthouse ? "Capacité d’accueil" : farmland ? "Type d’exploitation" : "Usage",
            guesthouse ? InputType.TYPE_CLASS_NUMBER : InputType.TYPE_CLASS_TEXT,
            previous.optString(guesthouse ? "guestCapacity" : farmland ? "farmingType" : "usage", ""));
        Spinner choice = guesthouse ? null : select(farmland ? "Irrigation" : "Constructibilité", CHOICE_LABELS);
        if (choice != null) {
            String value = previous.optString(farmland ? "irrigation" : "buildability", "unknown");
            for (int i = 0; i < CHOICES.length; i++) if (CHOICES[i].equals(value)) choice.setSelection(i);
        }
        String equipments = "";
        JSONArray savedAmenities = previous.optJSONArray("amenities");
        if (savedAmenities != null) {
            ArrayList<String> items = new ArrayList<>();
            for (int i = 0; i < savedAmenities.length(); i++) items.add(savedAmenities.optString(i));
            equipments = String.join(", ", items);
        }
        EditText amenities = guesthouse ? field("Équipements séparés par des virgules",
            InputType.TYPE_CLASS_TEXT, equipments) : null;
        draftCover = showCover(existing);
        draftCoverStatus = text(content, "Photo de couverture facultative · JPEG ou PNG · 2 Mio maximum", 16);
        draftCoverStatus.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        selectedCover = null;
        removeCover = false;
        button("Choisir une photo", this::pickCover);
        button("Retirer la photo", () -> {
            selectedCover = null;
            removeCover = true;
            draftCover.setImageDrawable(null);
            draftCover.setVisibility(View.GONE);
            draftCoverStatus.setText("La photo sera retirée à l’enregistrement.");
        });
        addStatus();

        button("Enregistrer et continuer", () -> {
            if (busy) return;
            try {
                JSONObject attributes = new JSONObject();
                if (guesthouse) {
                    int rooms = Integer.parseInt(value(primary));
                    int capacity = Integer.parseInt(value(secondary));
                    if (rooms <= 0 || capacity <= 0) throw new IllegalArgumentException();
                    LinkedHashSet<String> equipment = new LinkedHashSet<>();
                    for (String item : value(amenities).split(",")) if (!item.trim().isEmpty()) equipment.add(item.trim());
                    attributes.put("rooms", rooms).put("guestCapacity", capacity).put("amenities", new JSONArray(equipment));
                } else {
                    double surface = new BigDecimal(value(primary).replace(',', '.')).doubleValue();
                    if (surface <= 0 || !Double.isFinite(surface) || value(secondary).isEmpty()) throw new IllegalArgumentException();
                    attributes.put(unit != null && unit.getSelectedItemPosition() == 1 ? "areaHectares" : "areaM2", surface)
                        .put(farmland ? "farmingType" : "usage", value(secondary))
                        .put(farmland ? "irrigation" : "buildability", CHOICES[choice.getSelectedItemPosition()]);
                }
                long millimes = new BigDecimal(value(amount).replace(',', '.')).movePointRight(3).longValueExact();
                if (millimes <= 0 || value(title).isEmpty() || value(description).isEmpty()) throw new IllegalArgumentException();
                JSONObject payload = new JSONObject().put("title", value(title)).put("description", value(description))
                    .put("priceMillimes", millimes).put("communeId", communes.get(commune.getSelectedItemPosition()).optString("id"))
                    .put("attributes", attributes);
                if (selectedCover != null) {
                    payload.put("photo", Base64.encodeToString(selectedCover, Base64.NO_WRAP));
                } else if (removeCover) {
                    payload.put("photo", JSONObject.NULL);
                }
                run(() -> api.call("PATCH", draftPath(), payload, etag), result -> {
                    acceptTag(result);
                    JSONObject phone = result.body.optJSONObject("phone");
                    if (phone != null && phone.optBoolean("verified")) {
                        showReview(result.body);
                    } else {
                        showPhone();
                    }
                });
            } catch (Exception error) {
                status.setText("Vérifie les champs et saisis des valeurs positives.");
            }
        });
    }

    private void showPhone() {
        screen("Vérification du téléphone");
        button("Retour à la recherche", this::showSearch);
        text(content, "Utilise un numéro fictif dans ce parcours de démonstration.", 16);
        EditText phone = field("Téléphone tunisien · 8 chiffres", InputType.TYPE_CLASS_PHONE, draftPhone);
        addStatus();
        button("Recevoir un code", () -> {
            if (busy) return;
            String number = value(phone).replace(" ", "");
            if (number.startsWith("+216")) number = number.substring(4);
            if (!number.matches("[0-9]{8}")) {
                status.setText("Saisis huit chiffres après +216.");
                return;
            }
            draftPhone = number;
            String normalized = "+216" + number;
            run(() -> api.call("PUT", draftPath() + "/phone", new JSONObject().put("phone", normalized), etag),
                updated -> {
                    acceptTag(updated);
                    requestCode();
                });
        });
    }

    private void requestCode() {
        run(() -> api.call("POST", draftPath() + "/sms-challenges", new JSONObject(), etag), challenge -> {
            acceptTag(challenge);
            challengeId = challenge.body.optString("challengeId");
            showCode(challenge.body.optString("maskedPhone"));
        });
    }

    private void showCode(String maskedPhone) {
        screen("Code SMS");
        text(content, maskedPhone, 16);
        text(content, "Code de démonstration · 123456", 16);
        EditText code = field("Code à 6 chiffres", InputType.TYPE_CLASS_NUMBER, "");
        code.setAutofillHints("smsOTPCode");
        addStatus();
        button("Vérifier", () -> {
            String entered = value(code);
            if (!entered.matches("[0-9]{6}")) {
                status.setText("Saisis un code à six chiffres.");
                return;
            }
            run(() -> api.call("POST", draftPath() + "/sms-challenges/" + Uri.encode(challengeId) + "/verify",
                new JSONObject().put("code", entered), etag), verified -> {
                acceptTag(verified);
                showReview(verified.body);
            });
        });
        button("Renvoyer le code", this::requestCode);
        button("Modifier le numéro", this::showPhone);
    }

    private void showReview(JSONObject draft) {
        screen("Aperçu de l’annonce");
        text(content, draft.optString("title"), 22);
        text(content, price(draft), 18);
        showCover(draft);
        text(content, draft.optString("description"), 16);
        showAttributes(draft);
        JSONObject commune = draft.optJSONObject("commune");
        if (commune != null) text(content, commune.optString("name"), 16);
        text(content, "Téléphone vérifié", 16);
        addStatus();
        button("Soumettre à la modération", () -> run(
            () -> api.call("POST", draftPath() + "/submit", new JSONObject(), etag), submitted -> {
                rememberDraft(null);
                draftCategory = null;
                draftPhone = null;
                challengeId = null;
                etag = null;
                screen("Annonce en modération");
                text(content, "Tu pourras retrouver cette annonce dans la recherche après son approbation.", 16);
                button("Mes annonces", this::showOwnerListings);
                button("Retour à la recherche", this::showSearch);
            }));
        button("Retour à la recherche", this::showSearch);
    }

    private ImageView showCover(JSONObject listing) {
        ImageView image = new ImageView(this);
        image.setScaleType(ImageView.ScaleType.CENTER_CROP);
        image.setContentDescription("Photo de couverture");
        image.setVisibility(View.GONE);
        int height = Math.round(200 * getResources().getDisplayMetrics().density);
        content.addView(image, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, height));

        JSONArray photos = listing.optJSONArray("photos");
        if (photos != null && photos.length() > 0) {
            String path = photos.optString(0);
            executor.execute(() -> {
                try {
                    Bitmap bitmap = CoverPhoto.preview(api.photo(path));
                    runOnUiThread(() -> {
                        if (isDestroyed() || !image.isAttachedToWindow()) return;
                        if (image == draftCover && (selectedCover != null || removeCover)) return;
                        image.setImageBitmap(bitmap);
                        image.setVisibility(View.VISIBLE);
                    });
                } catch (Exception error) {
                    // The title and description remain available when the photo cannot be fetched.
                }
            });
        }
        return image;
    }

    private void pickCover() {
        Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        picker.addCategory(Intent.CATEGORY_OPENABLE);
        picker.setType("image/*");
        picker.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/jpeg", "image/png"});
        try {
            startActivityForResult(picker, PICK_COVER);
        } catch (ActivityNotFoundException error) {
            draftCoverStatus.setText("Aucun sélecteur de photos disponible.");
        }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent result) {
        super.onActivityResult(requestCode, resultCode, result);
        if (requestCode != PICK_COVER || resultCode != RESULT_OK || result == null
                || result.getData() == null || draftCover == null) return;
        Uri uri = result.getData();
        run(() -> {
            byte[] bytes;
            try (InputStream input = getContentResolver().openInputStream(uri)) {
                bytes = CoverPhoto.read(input);
            }
            return new SelectedPhoto(bytes, CoverPhoto.preview(bytes));
        }, photo -> {
            selectedCover = photo.bytes;
            removeCover = false;
            draftCover.setImageBitmap(photo.bitmap);
            draftCover.setVisibility(View.VISIBLE);
            draftCoverStatus.setText("Photo sélectionnée.");
        });
    }

    private static final class SelectedPhoto {
        final byte[] bytes;
        final Bitmap bitmap;

        SelectedPhoto(byte[] bytes, Bitmap bitmap) {
            this.bytes = bytes;
            this.bitmap = bitmap;
        }
    }

    private String draftPath() {
        return "/me/listings/" + Uri.encode(draftId);
    }

    private void acceptTag(Api.Result result) {
        if (result.etag != null) etag = result.etag;
    }

    private interface Request<T> {
        T load() throws Exception;
    }

    private interface Complete<T> {
        void receive(T result);
    }

    private <T> void run(Request<T> request, Complete<T> complete) {
        if (busy) return;
        busy = true;
        status.setText("Chargement…");
        executor.execute(() -> {
            try {
                T result = request.load();
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    busy = false;
                    status.setText("");
                    complete.receive(result);
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    busy = false;
                    String message = error.getLocalizedMessage();
                    status.setText(message == null ? "Service indisponible. Réessaie." : message);
                });
            }
        });
    }

    private void screen(String title) {
        backAction = null;
        scroll = new ScrollView(this);
        screenContent(title);
        scroll.addView(content);
        setContentView(scroll);
    }

    private void screenContent(String title) {
        content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        int padding = Math.round(20 * getResources().getDisplayMetrics().density);
        content.setPadding(padding, padding, padding, padding);
        content.setBackgroundColor(Color.rgb(250, 247, 241));
        text(content, title, 26).setAccessibilityHeading(true);
    }

    private void addStatus() {
        status = text(content, "", 16);
        status.setTag("status");
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
    }

    private TextView text(LinearLayout parent, String value, int size) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextColor(Color.rgb(28, 51, 45));
        view.setTextSize(size);
        parent.addView(view);
        return view;
    }

    private Button button(String label, Runnable action) {
        Button button = new Button(this);
        button.setAllCaps(false);
        button.setText(label);
        button.setOnClickListener(view -> {
            if (!busy) action.run();
        });
        content.addView(button);
        return button;
    }

    private EditText field(String label, int type, String initial) {
        TextView title = text(content, label, 16);
        EditText field = new EditText(this);
        field.setId(View.generateViewId());
        title.setLabelFor(field.getId());
        field.setInputType(type);
        field.setText(initial);
        content.addView(field);
        return field;
    }

    private Spinner select(String label, String[] choices) {
        TextView title = text(content, label, 16);
        Spinner spinner = new Spinner(this);
        spinner.setId(View.generateViewId());
        title.setLabelFor(spinner.getId());
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, choices);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        spinner.setAdapter(adapter);
        content.addView(spinner);
        return spinner;
    }

    private String[] communeNames(boolean all) {
        ArrayList<String> names = new ArrayList<>();
        if (all) names.add("Toutes les communes");
        for (JSONObject commune : communes) names.add(commune.optString("name"));
        return names.toArray(new String[0]);
    }

    private int decimalInput() {
        return InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL;
    }

    private String value(EditText input) {
        return input.getText().toString().trim();
    }

    private String price(JSONObject item) {
        NumberFormat format = NumberFormat.getNumberInstance(Locale.FRANCE);
        format.setMaximumFractionDigits(3);
        return format.format(BigDecimal.valueOf(item.optLong("priceMillimes"), 3)) + " DT";
    }

    private String categoryLabel(String key) {
        for (int i = 0; i < CATEGORIES.length; i++) if (CATEGORIES[i].equals(key)) return LABELS[i];
        return key;
    }

    private String choiceLabel(String key) {
        for (int i = 0; i < CHOICES.length; i++) if (CHOICES[i].equals(key)) return CHOICE_LABELS[i];
        return CHOICE_LABELS[2];
    }
}
