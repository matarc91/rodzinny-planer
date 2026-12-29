package pl.rodzinnyplaner.app.widget;

import android.content.Context;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;

public class WidgetTaskToggleWorker extends Worker {
    private static final String TAG = "WidgetToggleWorker";
    private static final String UNIQUE_WORK_NAME = "rp_widget_task_toggle_sync";

    public WidgetTaskToggleWorker(@NonNull Context context, @NonNull WorkerParameters workerParams) {
        super(context, workerParams);
    }

    public static void enqueue(Context context) {
        Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();

        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(WidgetTaskToggleWorker.class)
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                .build();

        WorkManager.getInstance(context.getApplicationContext())
                .enqueueUniqueWork(UNIQUE_WORK_NAME, ExistingWorkPolicy.REPLACE, request);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        String apiUrl = WidgetStore.getApiUrl(context);
        String authToken = WidgetStore.getAuthToken(context);
        String familyId = WidgetStore.getFamilyId(context);

        if (apiUrl.isEmpty() || authToken.isEmpty() || familyId.isEmpty()) {
            return Result.success();
        }

        if (apiUrl.endsWith("/")) {
            apiUrl = apiUrl.substring(0, apiUrl.length() - 1);
        }

        JSONArray queue = WidgetStore.getPendingTogglesArray(context);
        if (queue.length() == 0) {
            return Result.success();
        }

        boolean needsRetry = false;
        for (int i = 0; i < queue.length(); i++) {
            JSONObject item = queue.optJSONObject(i);
            if (item == null || item.optBoolean("synced", false)) continue;

            String taskId = item.optString("taskId", "");
            String periodKey = item.optString("periodKey", "");
            String targetDate = item.optString("targetDate", "");
            boolean desiredDone = item.optBoolean("done", false);
            long timestamp = item.optLong("timestamp", 0);

            if (taskId.isEmpty()) {
                WidgetStore.markToggleSynced(context, taskId, periodKey, timestamp);
                continue;
            }

            HttpURLConnection conn = null;
            try {
                String encodedFamily = URLEncoder.encode(familyId, "UTF-8");
                String encodedTask = URLEncoder.encode(taskId, "UTF-8");
                URL url = new URL(apiUrl + "/families/" + encodedFamily + "/state/tasks/" + encodedTask + "/toggle");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(10000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                conn.setRequestProperty("Authorization", "Bearer " + authToken);

                JSONObject body = new JSONObject();
                body.put("periodKey", periodKey);
                body.put("targetDate", targetDate);
                body.put("desiredDone", desiredDone);

                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }

                int code = conn.getResponseCode();
                if (code >= 200 && code < 300) {
                    WidgetStore.markToggleSynced(context, taskId, periodKey, timestamp);
                } else if (code == 401 || code == 403 || code == 404) {
                    Log.w(TAG, "Przerwano sync zadania " + taskId + " — HTTP " + code);
                    WidgetStore.markToggleSynced(context, taskId, periodKey, timestamp);
                } else {
                    Log.w(TAG, "Ponowienie sync zadania " + taskId + " — HTTP " + code);
                    needsRetry = true;
                }
            } catch (Exception e) {
                Log.w(TAG, "Błąd sieci przy sync zadania " + taskId + ": " + e.getMessage());
                needsRetry = true;
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }

        return needsRetry ? Result.retry() : Result.success();
    }
}
