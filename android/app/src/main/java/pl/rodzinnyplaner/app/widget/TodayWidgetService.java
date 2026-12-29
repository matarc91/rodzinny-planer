package pl.rodzinnyplaner.app.widget;

import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Paint;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import java.util.ArrayList;
import java.util.List;

import pl.rodzinnyplaner.app.R;

public class TodayWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new TodayRemoteViewsFactory(getApplicationContext());
    }

    private static class TodayRemoteViewsFactory implements RemoteViewsFactory {
        private final Context context;
        private List<WidgetStore.WidgetItem> items = new ArrayList<>();

        TodayRemoteViewsFactory(Context context) {
            this.context = context;
        }

        @Override
        public void onCreate() {
            loadData();
        }

        @Override
        public void onDataSetChanged() {
            loadData();
        }

        private void loadData() {
            WidgetStore.DisplayData data = WidgetStore.resolveDisplayDay(context);
            items = data.items != null ? data.items : new ArrayList<>();
        }

        @Override
        public void onDestroy() {
            items.clear();
        }

        @Override
        public int getCount() {
            return items.size();
        }

        @Override
        public RemoteViews getViewAt(int position) {
            if (position < 0 || position >= items.size()) return null;

            WidgetStore.WidgetItem item = items.get(position);
            RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_today_item);

            rv.setInt(
                    R.id.item_root,
                    "setBackgroundResource",
                    item.overdue && !item.done ? R.drawable.widget_item_overdue_bg : R.drawable.widget_item_bg
            );

            rv.setTextViewText(R.id.item_title, item.title);
            if (item.done) {
                rv.setTextColor(R.id.item_title, Color.parseColor("#8A8A95"));
                rv.setInt(R.id.item_title, "setPaintFlags", Paint.ANTI_ALIAS_FLAG | Paint.STRIKE_THRU_TEXT_FLAG);
            } else {
                rv.setTextColor(R.id.item_title, item.overdue ? Color.parseColor("#F5D08A") : Color.parseColor("#F3F3F5"));
                rv.setInt(R.id.item_title, "setPaintFlags", Paint.ANTI_ALIAS_FLAG);
            }

            if (item.meta != null && !item.meta.isEmpty()) {
                rv.setViewVisibility(R.id.item_meta, View.VISIBLE);
                rv.setTextViewText(R.id.item_meta, item.meta);
                rv.setTextColor(R.id.item_meta, item.overdue && !item.done ? Color.parseColor("#E2B053") : Color.parseColor("#A0A0AB"));
            } else {
                rv.setViewVisibility(R.id.item_meta, View.GONE);
            }

            if ("task".equals(item.type)) {
                rv.setViewVisibility(R.id.item_checkbox, View.VISIBLE);
                rv.setViewVisibility(R.id.item_dot, View.GONE);
                rv.setImageViewResource(
                        R.id.item_checkbox,
                        item.done ? R.drawable.widget_checkbox_checked : R.drawable.widget_checkbox_unchecked
                );

                Intent toggleFillIn = new Intent();
                toggleFillIn.setAction(TodayWidgetProvider.ACTION_TOGGLE_TASK);
                toggleFillIn.putExtra(TodayWidgetProvider.EXTRA_TASK_ID, item.id);
                toggleFillIn.putExtra(TodayWidgetProvider.EXTRA_PERIOD_KEY, item.periodKey);
                toggleFillIn.putExtra(TodayWidgetProvider.EXTRA_TARGET_DATE, item.targetDate);
                toggleFillIn.putExtra(TodayWidgetProvider.EXTRA_DESIRED_DONE, !item.done);
                rv.setOnClickFillInIntent(R.id.item_checkbox, toggleFillIn);
            } else {
                rv.setViewVisibility(R.id.item_checkbox, View.GONE);
                rv.setViewVisibility(R.id.item_dot, View.VISIBLE);
                int parsedColor;
                try {
                    parsedColor = Color.parseColor(item.color != null && !item.color.isEmpty() ? item.color : "#E2B053");
                } catch (Exception e) {
                    parsedColor = Color.parseColor("#E2B053");
                }
                rv.setInt(R.id.item_dot, "setColorFilter", parsedColor);
            }

            Intent openFillIn = new Intent();
            openFillIn.setAction(TodayWidgetProvider.ACTION_OPEN_APP);
            openFillIn.putExtra(TodayWidgetProvider.EXTRA_OPEN_TAB, item.tab != null ? item.tab : "today");
            rv.setOnClickFillInIntent(R.id.item_text_container, openFillIn);

            return rv;
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 1;
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public boolean hasStableIds() {
            return false;
        }
    }
}
