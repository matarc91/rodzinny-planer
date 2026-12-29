package pl.rodzinnyplaner.app.widget;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import java.time.Duration;
import java.time.ZonedDateTime;
import java.util.concurrent.TimeUnit;

public class WidgetMidnightWorker extends Worker {
    private static final String UNIQUE_WORK_NAME = "rp_widget_midnight_refresh";

    public WidgetMidnightWorker(@NonNull Context context, @NonNull WorkerParameters workerParams) {
        super(context, workerParams);
    }

    public static void scheduleNext(Context context) {
        ZonedDateTime now = ZonedDateTime.now();
        ZonedDateTime nextRun = now.toLocalDate().plusDays(1).atTime(0, 1).atZone(now.getZone());
        long delayMs = Math.max(60_000L, Duration.between(now, nextRun).toMillis());

        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(WidgetMidnightWorker.class)
                .setInitialDelay(delayMs, TimeUnit.MILLISECONDS)
                .build();

        WorkManager.getInstance(context.getApplicationContext())
                .enqueueUniqueWork(UNIQUE_WORK_NAME, ExistingWorkPolicy.REPLACE, request);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        TodayWidgetProvider.refreshAllWidgets(context);
        scheduleNext(context);
        return Result.success();
    }
}
