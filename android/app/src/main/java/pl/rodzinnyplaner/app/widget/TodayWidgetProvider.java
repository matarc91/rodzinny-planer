package pl.rodzinnyplaner.app.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;

import pl.rodzinnyplaner.app.MainActivity;
import pl.rodzinnyplaner.app.R;

public class TodayWidgetProvider extends AppWidgetProvider {
    public static final String ACTION_TOGGLE_TASK = "pl.rodzinnyplaner.app.widget.ACTION_TOGGLE_TASK";
    public static final String ACTION_OPEN_APP = "pl.rodzinnyplaner.app.widget.ACTION_OPEN_APP";
    public static final String ACTION_REFRESH = "pl.rodzinnyplaner.app.widget.ACTION_REFRESH";

    public static final String EXTRA_TASK_ID = "task_id";
    public static final String EXTRA_PERIOD_KEY = "period_key";
    public static final String EXTRA_TARGET_DATE = "target_date";
    public static final String EXTRA_DESIRED_DONE = "desired_done";
    public static final String EXTRA_OPEN_TAB = "open_tab";

    private static PendingIntent createOpenAppPendingIntent(Context context, int requestCode, String deepLinkUri) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction(Intent.ACTION_VIEW);
        intent.setData(Uri.parse(deepLinkUri));
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    public static void refreshAllWidgets(Context context) {
        Context appContext = context.getApplicationContext();
        AppWidgetManager manager = AppWidgetManager.getInstance(appContext);
        ComponentName component = new ComponentName(appContext, TodayWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(component);
        if (ids == null || ids.length == 0) return;

        for (int id : ids) {
            updateWidget(appContext, manager, id);
        }
        manager.notifyAppWidgetViewDataChanged(ids, R.id.widget_list);
    }

    private static void updateWidget(Context context, AppWidgetManager manager, int appWidgetId) {
        WidgetStore.DisplayData data = WidgetStore.resolveDisplayDay(context);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_today);

        views.setTextViewText(R.id.widget_date_title, data.dateTitle);
        views.setTextViewText(R.id.widget_date_subtitle, data.dateSubtitle);
        views.setTextViewText(R.id.widget_shopping_badge, "🛒 " + data.shoppingCount);

        // Kliknięcia w nagłówku
        views.setOnClickPendingIntent(
                R.id.widget_header_date_container,
                createOpenAppPendingIntent(context, 1001, "pl.rodzinnyplaner.app://open?tab=today")
        );
        views.setOnClickPendingIntent(
                R.id.widget_shopping_badge,
                createOpenAppPendingIntent(context, 1002, "pl.rodzinnyplaner.app://open?tab=shopping")
        );
        views.setOnClickPendingIntent(
                R.id.widget_add_button,
                createOpenAppPendingIntent(context, 1003, "pl.rodzinnyplaner.app://open?action=quick-add")
        );

        // Adapter listy
        Intent serviceIntent = new Intent(context, TodayWidgetService.class);
        serviceIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        serviceIntent.setData(Uri.parse(serviceIntent.toUri(Intent.URI_INTENT_SCHEME)));
        views.setRemoteAdapter(R.id.widget_list, serviceIntent);
        views.setEmptyView(R.id.widget_list, R.id.widget_empty);

        if (!data.hasPayload) {
            views.setTextViewText(R.id.widget_empty, "Zaloguj się w aplikacji,\naby zsynchronizować widżet.");
        } else {
            views.setTextViewText(R.id.widget_empty, "Brak zaplanowanych wpisów.\nDotknij +, aby coś dodać.");
        }

        // Jawny PendingIntentTemplate (FLAG_MUTABLE wymagany dla fillInIntent, klasa jawna dla Android 14+)
        Intent templateIntent = new Intent(context, TodayWidgetProvider.class);
        templateIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        PendingIntent templatePendingIntent = PendingIntent.getBroadcast(
                context,
                appWidgetId,
                templateIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE
        );
        views.setPendingIntentTemplate(R.id.widget_list, templatePendingIntent);

        // Dolny pasek przypiętej notatki z Tablicy
        if (data.pinnedNote != null && !data.pinnedNote.trim().isEmpty()) {
            views.setViewVisibility(R.id.widget_pin_bar, View.VISIBLE);
            views.setTextViewText(R.id.widget_pin_text, "📌 " + data.pinnedNote.trim());
            views.setOnClickPendingIntent(
                    R.id.widget_pin_bar,
                    createOpenAppPendingIntent(context, 1004, "pl.rodzinnyplaner.app://open?tab=wall")
            );
        } else {
            views.setViewVisibility(R.id.widget_pin_bar, View.GONE);
        }

        manager.updateAppWidget(appWidgetId, views);
    }

    @Override
    public void onEnabled(Context context) {
        super.onEnabled(context);
        WidgetMidnightWorker.scheduleNext(context);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateWidget(context, appWidgetManager, appWidgetId);
        }
        appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetIds, R.id.widget_list);
        WidgetMidnightWorker.scheduleNext(context);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent == null || intent.getAction() == null) return;

        String action = intent.getAction();
        if (ACTION_TOGGLE_TASK.equals(action)) {
            String taskId = intent.getStringExtra(EXTRA_TASK_ID);
            String periodKey = intent.getStringExtra(EXTRA_PERIOD_KEY);
            String targetDate = intent.getStringExtra(EXTRA_TARGET_DATE);
            boolean desiredDone = intent.getBooleanExtra(EXTRA_DESIRED_DONE, true);

            WidgetStore.applyLocalTaskToggle(context, taskId, periodKey, targetDate, desiredDone);
            refreshAllWidgets(context);
            WidgetTaskToggleWorker.enqueue(context);
        } else if (ACTION_OPEN_APP.equals(action)) {
            String tab = intent.getStringExtra(EXTRA_OPEN_TAB);
            if (tab == null || tab.isEmpty()) tab = "today";
            Intent launch = new Intent(context, MainActivity.class);
            launch.setAction(Intent.ACTION_VIEW);
            launch.setData(Uri.parse("pl.rodzinnyplaner.app://open?tab=" + Uri.encode(tab)));
            launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            context.startActivity(launch);
        } else if (ACTION_REFRESH.equals(action)) {
            refreshAllWidgets(context);
        }
    }
}
