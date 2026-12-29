package pl.rodzinnyplaner.app.widget;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;

public class WidgetStore {
    public static final String PREFS_NAME = "rp_widget_prefs";
    private static final String KEY_PAYLOAD = "payload_json";
    private static final String KEY_API_URL = "api_url";
    private static final String KEY_AUTH_TOKEN = "auth_token";
    private static final String KEY_FAMILY_ID = "family_id";
    private static final String KEY_PENDING_TOGGLES = "pending_toggles";

    public static class WidgetItem {
        public String type;
        public String id;
        public String title;
        public String meta;
        public String color;
        public boolean overdue;
        public boolean done;
        public String periodKey;
        public String targetDate;
        public String tab;
    }

    public static class DisplayData {
        public String dateTitle;
        public String dateSubtitle;
        public boolean showingTomorrow;
        public int shoppingCount;
        public String pinnedNote;
        public boolean hasPayload;
        public List<WidgetItem> items = new ArrayList<>();
    }

    private static SharedPreferences getPrefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static void saveSyncData(Context context, String payloadJson, String apiUrl, String authToken, String familyId) {
        SharedPreferences.Editor editor = getPrefs(context).edit();
        if (payloadJson != null && !payloadJson.isEmpty()) {
            editor.putString(KEY_PAYLOAD, payloadJson);
        }
        if (apiUrl != null) {
            editor.putString(KEY_API_URL, apiUrl);
        }
        if (authToken != null) {
            editor.putString(KEY_AUTH_TOKEN, authToken);
        }
        if (familyId != null) {
            editor.putString(KEY_FAMILY_ID, familyId);
        }
        editor.apply();
    }

    public static void clearAll(Context context) {
        getPrefs(context).edit().clear().apply();
    }

    public static String getApiUrl(Context context) {
        return getPrefs(context).getString(KEY_API_URL, "");
    }

    public static String getAuthToken(Context context) {
        return getPrefs(context).getString(KEY_AUTH_TOKEN, "");
    }

    public static String getFamilyId(Context context) {
        return getPrefs(context).getString(KEY_FAMILY_ID, "");
    }

    private static String formatPolishDate(LocalDate date) {
        try {
            DateTimeFormatter fmt = DateTimeFormatter.ofPattern("EEE, d MMM", new Locale("pl", "PL"));
            String formatted = date.format(fmt);
            if (!formatted.isEmpty()) {
                return Character.toUpperCase(formatted.charAt(0)) + formatted.substring(1);
            }
            return formatted;
        } catch (Exception e) {
            return date.toString();
        }
    }

    public static DisplayData resolveDisplayDay(Context context) {
        DisplayData result = new DisplayData();
        LocalDate today = LocalDate.now();
        LocalDate tomorrow = today.plusDays(1);
        String todayKey = today.toString();
        String tomorrowKey = tomorrow.toString();

        String rawPayload = getPrefs(context).getString(KEY_PAYLOAD, null);
        if (rawPayload == null || rawPayload.isEmpty()) {
            result.hasPayload = false;
            result.dateTitle = formatPolishDate(today);
            result.dateSubtitle = "Otwórz aplikację, aby zsynchronizować";
            result.shoppingCount = 0;
            result.pinnedNote = "";
            return result;
        }

        result.hasPayload = true;
        try {
            JSONObject root = new JSONObject(rawPayload);
            result.shoppingCount = root.optInt("shoppingCount", 0);
            result.pinnedNote = root.optString("pinnedNote", "");
            String familyName = root.optString("familyName", "Rodzinny Planer");
            JSONObject days = root.optJSONObject("days");

            JSONArray selectedArr = null;
            boolean showingTomorrow = false;
            if (days != null) {
                JSONArray todayArr = days.optJSONArray(todayKey);
                if (todayArr != null && todayArr.length() > 0) {
                    selectedArr = todayArr;
                } else {
                    JSONArray tomorrowArr = days.optJSONArray(tomorrowKey);
                    if (tomorrowArr != null && tomorrowArr.length() > 0) {
                        selectedArr = tomorrowArr;
                        showingTomorrow = true;
                    }
                }
            }

            result.showingTomorrow = showingTomorrow;
            if (showingTomorrow) {
                result.dateTitle = "Jutro • " + formatPolishDate(tomorrow);
                result.dateSubtitle = "Dziś wolne • " + familyName;
            } else {
                result.dateTitle = formatPolishDate(today);
                result.dateSubtitle = "Dziś • " + familyName;
            }

            if (selectedArr != null) {
                for (int i = 0; i < selectedArr.length(); i++) {
                    JSONObject obj = selectedArr.optJSONObject(i);
                    if (obj == null) continue;
                    WidgetItem item = new WidgetItem();
                    item.type = obj.optString("type", "task");
                    item.id = obj.optString("id", "");
                    item.title = obj.optString("title", "");
                    item.meta = obj.optString("meta", "");
                    item.color = obj.optString("color", "#E2B053");
                    item.overdue = obj.optBoolean("overdue", false);
                    item.done = obj.optBoolean("done", false);
                    item.periodKey = obj.optString("periodKey", "");
                    item.targetDate = obj.optString("targetDate", todayKey);
                    item.tab = obj.optString("tab", "event".equals(item.type) ? "calendar" : "tasks");
                    result.items.add(item);
                }
            }
        } catch (Exception e) {
            result.dateTitle = formatPolishDate(today);
            result.dateSubtitle = "Rodzinny Planer";
        }

        return result;
    }

    public static synchronized void applyLocalTaskToggle(
            Context context,
            String taskId,
            String periodKey,
            String targetDate,
            boolean desiredDone
    ) {
        if (taskId == null || taskId.isEmpty() || periodKey == null || periodKey.isEmpty()) return;
        SharedPreferences prefs = getPrefs(context);
        long now = System.currentTimeMillis();

        // 1. Natychmiastowa aktualizacja lokalnego snapshotu widżetu
        String rawPayload = prefs.getString(KEY_PAYLOAD, null);
        String updatedPayload = rawPayload;
        if (rawPayload != null && !rawPayload.isEmpty()) {
            try {
                JSONObject root = new JSONObject(rawPayload);
                JSONObject days = root.optJSONObject("days");
                if (days != null) {
                    Iterator<String> keys = days.keys();
                    while (keys.hasNext()) {
                        String dayKey = keys.next();
                        JSONArray arr = days.optJSONArray(dayKey);
                        if (arr == null) continue;
                        for (int i = 0; i < arr.length(); i++) {
                            JSONObject item = arr.optJSONObject(i);
                            if (item == null) continue;
                            if ("task".equals(item.optString("type"))
                                    && taskId.equals(item.optString("id"))
                                    && periodKey.equals(item.optString("periodKey"))) {
                                item.put("done", desiredDone);
                            }
                        }
                    }
                }
                updatedPayload = root.toString();
            } catch (Exception ignored) {
            }
        }

        // 2. Dodanie / aktualizacja wpisu w kolejce pending_toggles
        JSONArray queue = getPendingTogglesArray(context);
        JSONArray nextQueue = new JSONArray();
        for (int i = 0; i < queue.length(); i++) {
            JSONObject entry = queue.optJSONObject(i);
            if (entry == null) continue;
            if (taskId.equals(entry.optString("taskId")) && periodKey.equals(entry.optString("periodKey"))) {
                continue;
            }
            nextQueue.put(entry);
        }

        try {
            JSONObject newEntry = new JSONObject();
            newEntry.put("taskId", taskId);
            newEntry.put("periodKey", periodKey);
            newEntry.put("targetDate", targetDate != null ? targetDate : LocalDate.now().toString());
            newEntry.put("done", desiredDone);
            newEntry.put("synced", false);
            newEntry.put("timestamp", now);
            nextQueue.put(newEntry);
        } catch (Exception ignored) {
        }

        SharedPreferences.Editor editor = prefs.edit();
        if (updatedPayload != null) {
            editor.putString(KEY_PAYLOAD, updatedPayload);
        }
        editor.putString(KEY_PENDING_TOGGLES, nextQueue.toString());
        editor.commit();
    }

    public static synchronized JSONArray getPendingTogglesArray(Context context) {
        String raw = getPrefs(context).getString(KEY_PENDING_TOGGLES, "[]");
        try {
            return new JSONArray(raw);
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public static synchronized void markToggleSynced(Context context, String taskId, String periodKey, long timestamp) {
        JSONArray queue = getPendingTogglesArray(context);
        JSONArray nextQueue = new JSONArray();
        for (int i = 0; i < queue.length(); i++) {
            JSONObject entry = queue.optJSONObject(i);
            if (entry == null) continue;
            if (taskId.equals(entry.optString("taskId"))
                    && periodKey.equals(entry.optString("periodKey"))
                    && entry.optLong("timestamp", 0) <= timestamp) {
                continue;
            }
            nextQueue.put(entry);
        }
        getPrefs(context).edit().putString(KEY_PENDING_TOGGLES, nextQueue.toString()).commit();
    }

    public static synchronized void clearPendingToggles(Context context, JSONArray itemsToRemove) {
        if (itemsToRemove == null || itemsToRemove.length() == 0) {
            getPrefs(context).edit().putString(KEY_PENDING_TOGGLES, "[]").commit();
            return;
        }
        JSONArray queue = getPendingTogglesArray(context);
        JSONArray nextQueue = new JSONArray();
        for (int i = 0; i < queue.length(); i++) {
            JSONObject entry = queue.optJSONObject(i);
            if (entry == null) continue;
            boolean shouldRemove = false;
            for (int j = 0; j < itemsToRemove.length(); j++) {
                JSONObject rem = itemsToRemove.optJSONObject(j);
                if (rem == null) continue;
                if (entry.optString("taskId").equals(rem.optString("taskId"))
                        && entry.optString("periodKey").equals(rem.optString("periodKey"))
                        && entry.optLong("timestamp", 0) <= rem.optLong("timestamp", Long.MAX_VALUE)) {
                    shouldRemove = true;
                    break;
                }
            }
            if (!shouldRemove) {
                nextQueue.put(entry);
            }
        }
        getPrefs(context).edit().putString(KEY_PENDING_TOGGLES, nextQueue.toString()).commit();
    }
}
