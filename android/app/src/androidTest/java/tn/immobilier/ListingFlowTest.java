package tn.immobilier;

import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.TextView;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.rules.ActivityScenarioRule;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import org.hamcrest.Description;
import org.hamcrest.Matcher;
import org.hamcrest.TypeSafeMatcher;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.action.ViewActions.closeSoftKeyboard;
import static androidx.test.espresso.action.ViewActions.replaceText;
import static androidx.test.espresso.action.ViewActions.scrollTo;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.ViewMatchers.isDisplayed;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static org.hamcrest.Matchers.startsWith;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

@RunWith(AndroidJUnit4.class)
public class ListingFlowTest {
    @Rule public final ActivityScenarioRule<MainActivity> activity = new ActivityScenarioRule<>(MainActivity.class);

    @Test public void listingBecomesVisibleAfterModeration() throws Exception {
        waitFor(withText(startsWith("Terrain à Tunis")));
        press("Déposer une annonce");
        press("Continuer");
        waitFor(withText("Détails · Terrain"));
        fill("Titre", "Terrain recette Android");
        fill("Description", "Dossier fictif de recette");
        fill("Prix en dinars", "40000");
        fill("Surface", "250");
        fill("Usage", "Habitation");
        press("Enregistrer et continuer");
        waitFor(withText("Vérification du téléphone"));
        activity.getScenario().close();
        try (ActivityScenario<MainActivity> reopened = ActivityScenario.launch(MainActivity.class)) {
            waitFor(withText(startsWith("Terrain à Tunis")));
            press("Reprendre le dépôt");
            waitFor(withText("Détails · Terrain"));
            onView(field("Titre")).check(matches(withText("Terrain recette Android")));
            onView(field("Description")).check(matches(withText("Dossier fictif de recette")));
            press("Enregistrer et continuer");
            waitFor(withText("Vérification du téléphone"));
            finishModerationFlow();
        }
    }

    private void finishModerationFlow() throws Exception {
        fill("Téléphone tunisien · 8 chiffres", "00000042");
        press("Recevoir un code");
        waitFor(withText("Code SMS"));
        fill("Code à 6 chiffres", "000000");
        press("Vérifier");
        waitFor(withText("Code incorrect. Vérifie la saisie."));
        fill("Code à 6 chiffres", "123456");
        press("Vérifier");
        waitFor(withText("Aperçu de l’annonce"));
        press("Soumettre à la modération");
        waitFor(withText("Annonce en modération"));

        Api api = new Api();
        JSONObject pending = api.call("GET", "/me/listings?status=pending", null, null)
            .body.getJSONArray("items").getJSONObject(0);
        assertEquals("Terrain recette Android", pending.getString("title"));
        assertFalse(api.call("GET", "/listings", null, null).body.toString().contains(pending.getString("id")));
        press("Mes annonces");
        String title = pending.getString("title");
        waitFor(withText(title + "\nEn modération"));
        press(title + "\nEn modération");
        waitFor(withText("Historique"));
        String listingId = pending.getString("id");
        decide(listingId, new JSONObject().put("decision", "refuse").put("reason", "Description à préciser."));
        press("Retour à mes annonces");
        waitFor(withText(title + "\nRefusée"));
        press(title + "\nRefusée");
        waitFor(withText("Motif : Description à préciser."));
        press("Corriger cette annonce");
        waitFor(withText("Motif du refus : Description à préciser."));
        fill("Description", "Description corrigée pour la recette");
        press("Enregistrer et continuer");
        waitFor(withText("Aperçu de l’annonce"));
        press("Soumettre à la modération");
        waitFor(withText("Annonce en modération"));
        JSONObject corrected = api.call("GET", "/me/listings/" + listingId, null, null).body;
        assertEquals("pending", corrected.getString("status"));
        assertEquals("Description corrigée pour la recette", corrected.getString("description"));
        decide(listingId, new JSONObject().put("decision", "approve"));
        press("Mes annonces");
        waitFor(withText(title + "\nPubliée"));

        press("Retour à la recherche");
        press("Rechercher");
        Matcher<View> result = withText(startsWith("Terrain recette Android"));
        waitFor(result);
        onView(result).perform(click());
        waitFor(withText("Description corrigée pour la recette"));
        onView(withText("Terrain recette Android")).check(matches(isDisplayed()));
        decide(pending.getString("id"), new JSONObject().put("decision", "withdraw").put("reason", "Dossier en double."));
        androidx.test.espresso.Espresso.pressBack();
        press("Mes annonces");
        waitFor(withText(title + "\nRetirée"));
        press(title + "\nRetirée");
        waitFor(withText("Motif : Dossier en double."));
    }

    private static void press(String label) {
        onView(withText(label)).perform(scrollTo(), click());
    }

    private static void fill(String label, String value) {
        onView(field(label)).perform(scrollTo(), replaceText(value), closeSoftKeyboard());
    }

    private static Matcher<View> field(String label) {
        return new TypeSafeMatcher<View>() {
            @Override public void describeTo(Description description) {
                description.appendText("champ associé à " + label);
            }

            @Override protected boolean matchesSafely(View view) {
                if (!(view instanceof EditText) || !(view.getParent() instanceof ViewGroup)) return false;
                ViewGroup group = (ViewGroup) view.getParent();
                int index = group.indexOfChild(view);
                if (index < 1 || !(group.getChildAt(index - 1) instanceof TextView)) return false;
                TextView caption = (TextView) group.getChildAt(index - 1);
                return caption.getLabelFor() == view.getId() && label.contentEquals(caption.getText());
            }
        };
    }

    private static void waitFor(Matcher<View> view) {
        long deadline = SystemClock.uptimeMillis() + 10000;
        RuntimeException last = null;
        while (SystemClock.uptimeMillis() < deadline) {
            try {
                onView(view).check(matches(isDisplayed()));
                return;
            } catch (androidx.test.espresso.NoMatchingViewException error) {
                last = error;
            }
            SystemClock.sleep(150);
        }
        throw new AssertionError("Vue introuvable : " + view, last);
    }

    private static void decide(String id, JSONObject payload) throws Exception {
        URL resource = new URL("http://10.0.2.2:3000/v1/admin/listings/" + id);
        HttpURLConnection review = (HttpURLConnection) resource.openConnection();
        review.setRequestProperty("Authorization", "Bearer dev-admin");
        String etag;
        try {
            assertEquals(200, review.getResponseCode());
            etag = review.getHeaderField("ETag");
        } finally {
            review.disconnect();
        }
        HttpURLConnection decision = (HttpURLConnection) new URL(resource.toString() + "/decisions").openConnection();
        decision.setRequestMethod("POST");
        decision.setRequestProperty("Authorization", "Bearer dev-admin");
        decision.setRequestProperty("If-Match", etag);
        decision.setRequestProperty("Content-Type", "application/json");
        decision.setDoOutput(true);
        try {
            try (java.io.OutputStream body = decision.getOutputStream()) {
                body.write(payload.toString().getBytes(StandardCharsets.UTF_8));
            }
            assertEquals(200, decision.getResponseCode());
        } finally {
            decision.disconnect();
        }
    }
}
