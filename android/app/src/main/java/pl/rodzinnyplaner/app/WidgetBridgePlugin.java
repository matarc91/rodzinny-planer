package pl.rodzinnyplaner.app;

import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;

import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.customtabs.CustomTabsIntent;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

import pl.rodzinnyplaner.app.widget.TodayWidgetProvider;
import pl.rodzinnyplaner.app.widget.WidgetMidnightWorker;
import pl.rodzinnyplaner.app.widget.WidgetStore;

@CapacitorPlugin(name = "RodzinnyPlanerWidget")
public class WidgetBridgePlugin extends Plugin {

    @PluginMethod
    public void syncWidgetData(PluginCall call) {
        Context context = getContext();
        String payloadJson = call.getString("payloadJson", "");
        String apiUrl = call.getString("apiUrl", "");
        String authToken = call.getString("authToken", "");
        String familyId = call.getString("familyId", "");

        WidgetStore.saveSyncData(context, payloadJson, apiUrl, authToken, familyId);
        TodayWidgetProvider.refreshAllWidgets(context);
        WidgetMidnightWorker.scheduleNext(context);

        call.resolve(new JSObject().put("success", true));
    }

    @PluginMethod
    public void getPendingToggles(PluginCall call) {
        JSONArray queue = WidgetStore.getPendingTogglesArray(getContext());
        JSArray jsArray;
        try {
            jsArray = new JSArray(queue.toString());
        } catch (Exception e) {
            jsArray = new JSArray();
        }
        JSObject result = new JSObject();
        result.put("toggles", jsArray);
        call.resolve(result);
    }

    @PluginMethod
    public void clearPendingToggles(PluginCall call) {
        JSArray items = call.getArray("items");
        WidgetStore.clearPendingToggles(getContext(), items);
        call.resolve(new JSObject().put("success", true));
    }

    @PluginMethod
    public void clearWidgetData(PluginCall call) {
        Context context = getContext();
        WidgetStore.clearAll(context);
        TodayWidgetProvider.refreshAllWidgets(context);
        call.resolve(new JSObject().put("success", true));
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String urlString = call.getString("url");
        if (urlString == null || urlString.trim().isEmpty()) {
            call.reject("Brak adresu URL.");
            return;
        }

        Uri uri = Uri.parse(urlString.trim());
        try {
            CustomTabColorSchemeParams colorParams = new CustomTabColorSchemeParams.Builder()
                    .setToolbarColor(Color.parseColor("#121214"))
                    .build();

            CustomTabsIntent customTabsIntent = new CustomTabsIntent.Builder()
                    .setDefaultColorSchemeParams(colorParams)
                    .setShowTitle(true)
                    .build();

            customTabsIntent.launchUrl(getActivity(), uri);
            call.resolve(new JSObject().put("success", true));
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Intent.ACTION_VIEW, uri);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                call.resolve(new JSObject().put("success", true).put("fallback", true));
            } catch (Exception ex) {
                call.reject("Nie udało się otworzyć przeglądarki: " + ex.getMessage());
            }
        }
    }
}
