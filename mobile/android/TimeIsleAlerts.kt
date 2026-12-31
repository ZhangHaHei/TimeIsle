package com.zhanghahei.timeisle

import android.Manifest
import android.net.ConnectivityManager
import android.net.Network
import androidx.activity.ComponentActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject

// The native side only receives dates and timer state. No titles, notes or login data.
object TimeIsleAlerts {
    private const val TASKS = "timeisle.reminders"
    private const val FOCUS = "timeisle.focus"
    private const val REMINDER_ID = 4201
    private const val TIMER_ID = 4202
    private const val HIDE_DETAILS = "hideDetails"
    private val handler = Handler(Looper.getMainLooper())
    private var nextCheck: Runnable? = null
    private fun cancelCheck() {
        nextCheck?.let { handler.removeCallbacks(it) }
        nextCheck = null
    }
    private fun prefs(c: Context) = c.getSharedPreferences("timeisle_alerts", Context.MODE_PRIVATE)
    private fun manager(c: Context) = requireNotNull(c.getSystemService(NotificationManager::class.java))
    private fun allowed(c: Context): Boolean = manager(c).areNotificationsEnabled() &&
        (Build.VERSION.SDK_INT < 33 || c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)

    fun attach(activity: ComponentActivity, web: WebView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        val origins = setOf("http://tauri.localhost", "https://tauri.localhost")
        TimeIsleFiles.attach(activity, web, origins)
        // WebView may keep reporting navigator.onLine=true without a default route.
        // Keep the reply channel scoped to the trusted main frame that subscribed.
        val connectivity = activity.getSystemService(ConnectivityManager::class.java)
        if (connectivity != null) {
            var client: JavaScriptReplyProxy? = null
            fun report() {
                if (activity.isDestroyed) return
                val online = runCatching { connectivity.activeNetwork != null }.getOrNull() ?: return
                client?.postMessage(if (online) "online" else "offline")
            }
            // During a Wi-Fi / cellular handover activeNetwork can briefly
            // refer to the old default. Re-read once after the burst settles.
            val settled = Runnable { report() }
            fun refresh() {
                web.post {
                    if (!activity.isDestroyed) {
                        report()
                        web.removeCallbacks(settled)
                        web.postDelayed(settled, 800)
                    }
                }
            }
            val callback = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) = refresh()
                override fun onLost(network: Network) = refresh()
            }
            if (runCatching { connectivity.registerDefaultNetworkCallback(callback) }.isSuccess) {
                WebViewCompat.addWebMessageListener(web, "TimeIsleNetwork", origins) { _, msg, _, main, reply ->
                    if (main && msg.data == "status") {
                        client = reply
                        report()
                    }
                }
                activity.lifecycle.addObserver(object : DefaultLifecycleObserver {
                    override fun onResume(owner: LifecycleOwner) = report()
                    override fun onDestroy(owner: LifecycleOwner) {
                        web.removeCallbacks(settled)
                        client = null
                        runCatching { connectivity.unregisterNetworkCallback(callback) }
                    }
                })
            }
        }
        WebViewCompat.addWebMessageListener(web, "TimeIsleAlerts", origins) { _, message, _, main, reply ->
            if (!main) return@addWebMessageListener
            val cmd = runCatching { JSONObject(message.data ?: "") }.getOrNull() ?: return@addWebMessageListener
            val store = prefs(activity)
            when (cmd.optString("action")) {
                "enable" -> {
                    store.edit().putBoolean("enabled", true).apply()
                    if (!allowed(activity)) {
                        if (Build.VERSION.SDK_INT >= 33 && activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                            activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 4200)
                        else activity.startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:" + activity.packageName)))
                    }
                }
                "diagnostics" -> if (store.getBoolean("enabled", false)) {
                    val next = JSONArray(store.getString("dates", "[]") ?: "[]").optLong(0, 0L)
                    val level = if (Build.VERSION.SDK_INT >= 26)
                        manager(activity).getNotificationChannel(TASKS)?.importance else null
                    reply.postMessage(JSONObject()
                        .put("type", "reminder")
                        .put("next", next)
                        .put("due", store.getLong("lastDue", 0L))
                        .put("submitted", store.getLong("lastSubmitted", 0L))
                        .put("channelBlocked", level == NotificationManager.IMPORTANCE_NONE)
                        .put("channelSettings", Build.VERSION.SDK_INT >= 26)
                        .toString())
                    return@addWebMessageListener
                }
                "focusChannel" -> if (Build.VERSION.SDK_INT >= 26 && store.getBoolean("enabled", false)) {
                    bellChannel(activity)
                    runCatching {
                        activity.startActivity(Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                            .putExtra(Settings.EXTRA_CHANNEL_ID, BELL))
                    }
                }
                "channel" -> if (Build.VERSION.SDK_INT >= 26 && store.getBoolean("enabled", false)) {
                    runCatching {
                        manager(activity).createNotificationChannel(
                            NotificationChannel(TASKS, "待办提醒", NotificationManager.IMPORTANCE_DEFAULT))
                        activity.startActivity(Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                            .putExtra(Settings.EXTRA_CHANNEL_ID, TASKS))
                    }.onFailure {
                        runCatching { activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            android.net.Uri.parse("package:" + activity.packageName))) }
                    }
                }
                "exact" -> if (Build.VERSION.SDK_INT >= 31 && allowed(activity) &&
                    store.getBoolean("enabled", false) && !precise(activity)) {
                    val uri = android.net.Uri.parse("package:" + activity.packageName)
                    runCatching {
                        activity.startActivity(Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, uri))
                    }.onFailure {
                        runCatching { activity.startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri)) }
                    }
                }
                "privacy" -> {
                    val hidden = cmd.opt("hidden") as? Boolean
                    if (hidden != null) {
                        store.edit().putBoolean(HIDE_DETAILS, hidden).apply()
                        // Withdraw visible details without touching pending alarms or consumed timestamps.
                        if (hidden) {
                            manager(activity).cancel(REMINDER_ID)
                            manager(activity).cancel(TIMER_ID)
                            manager(activity).cancel(BELL_ID)
                        }
                    }
                    reply.postMessage(if (store.getBoolean(HIDE_DETAILS, false)) "private" else "standard")
                    return@addWebMessageListener
                }
                "disable" -> {
                    cancelCheck()
                    clearBell(activity)
                    val hidden = store.getBoolean(HIDE_DETAILS, false)
                    store.edit().clear().putBoolean(HIDE_DETAILS, hidden).apply()
                    alarm(activity).cancel(pending(activity))
                    manager(activity).cancel(REMINDER_ID)
                    manager(activity).cancel(TIMER_ID)
                }
                "update" -> if (store.getBoolean("enabled", false) && allowed(activity)) {
                    val dates = cmd.optJSONArray("dates") ?: JSONArray()
                    val now = System.currentTimeMillis()
                    val upcoming = (0 until dates.length()).map { dates.optLong(it) }.filter { it > now }.distinct().sorted()
                    val saved = store.getString("dates", null)
                    val modeChanged = store.getBoolean("precise", false) != precise(activity)
                    if ((nextCheck == null && upcoming.isNotEmpty()) || modeChanged || saved != JSONArray(upcoming).toString()) {
                        fire(activity)
                        schedule(activity, upcoming)
                    }
                    updateBell(activity, cmd)
                    val start = cmd.optLong("runningSince")
                    val paused = cmd.optBoolean("paused")
                    // A chronometer would keep counting past the deadline if the WebView sleeps.
                    val due = cmd.optLong("focusDue")
                    if (!store.getBoolean(HIDE_DETAILS, false) && (start > 0 || paused || due > 0)) {
                        val title = when {
                            cmd.optBoolean("roundComplete") || due in 1L..now -> "本轮专注已结束"
                            paused -> "专注已暂停"
                            due > 0 -> "本轮结束时间 " + java.text.SimpleDateFormat(
                                "MM-dd HH:mm:ss", java.util.Locale.getDefault()
                            ).format(java.util.Date(due))
                            else -> "正在专注"
                        }
                        val b = notification(activity, FOCUS, "专注计时", TIMER_ID)
                            .setSmallIcon(android.R.drawable.ic_media_play)
                            .setContentTitle(title)
                            .setContentText("点按返回时光屿")
                            .setOnlyAlertOnce(true).setOngoing(true)
                        if (!paused && start > 0 && due == 0L)
                            b.setShowWhen(true).setWhen(start).setUsesChronometer(true)
                        manager(activity).notify(TIMER_ID, b.build())
                    } else manager(activity).cancel(TIMER_ID)
                }
            }
            reply.postMessage(if (!store.getBoolean("enabled", false)) "off" else if (!allowed(activity)) "blocked" else if (precise(activity)) "exact" else "on")
        }
    }
    // Separate PendingIntent and channel: a break must never replace a task alarm.
    private const val BELL = "timeisle.round"
    private const val BELL_ID = 4203
    private var roundCheck: Runnable? = null

    private fun bellIntent(c: Context) = PendingIntent.getBroadcast(
        c, BELL_ID, Intent(c, ReminderReceiver::class.java).setAction("timeisle.ROUND"),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    private fun clearBell(c: Context) {
        roundCheck?.let { handler.removeCallbacks(it) }
        roundCheck = null
        alarm(c).cancel(bellIntent(c))
        manager(c).cancel(BELL_ID)
        prefs(c).edit().remove("roundEnd").remove("restEnd").remove("over").remove("consumed").apply()
    }
    private fun bellChannel(c: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val channel = NotificationChannel(BELL, "专注到点", NotificationManager.IMPORTANCE_HIGH)
        channel.enableVibration(true)
        channel.setSound(Settings.System.DEFAULT_NOTIFICATION_URI,
            android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION).build())
        manager(c).createNotificationChannel(channel)
    }
    private fun updateBell(c: Context, cmd: JSONObject) {
        val now = System.currentTimeMillis()
        val end = cmd.optLong("signalEnd")
        val rest = cmd.optLong("signalRest")
        val over = cmd.optBoolean("signalOvertime")
        val store = prefs(c)
        if (end <= 0L || end > now + 86400000L || (rest != 0L && (over || rest <= end || rest - end > 3600000L))) {
            if (store.contains("roundEnd")) clearBell(c)
            return
        }
        if (end != store.getLong("roundEnd", 0L) || rest != store.getLong("restEnd", 0L) ||
            over != store.getBoolean("over", false)) {
            clearBell(c)
            // Importing an old timer or enabling notifications later must not replay an alert.
            val past = if (rest in 1..now) rest else if (end <= now) end else 0L
            store.edit().putLong("roundEnd", end).putLong("restEnd", rest)
                .putBoolean("over", over).putLong("consumed", past).apply()
        }
        fireBell(c)
    }
    fun fireBell(c: Context) {
        val store = prefs(c)
        val end = store.getLong("roundEnd", 0L)
        if (end <= 0L) return
        if (!store.getBoolean("enabled", false) || !allowed(c)) return clearBell(c)
        val rest = store.getLong("restEnd", 0L)
        val now = System.currentTimeMillis()
        val due = if (rest in 1..now) rest else if (end <= now) end else 0L
        var consumed = store.getLong("consumed", 0L)
        if (due > consumed) {
            // The receiver, native foreground callback and WebView share the main thread.
            consumed = due
            store.edit().putLong("consumed", due).apply()
            if (now - due < 60000L) {
                val title = when {
                    due == rest -> "休息结束，可以开始下一轮"
                    store.getBoolean("over", false) -> "倒计时结束，仍在计时"
                    rest > 0L -> "专注结束，休息一下"
                    else -> "倒计时结束，已暂停"
                }
                bellChannel(c)
                val b = alert(c, BELL, "专注到点", BELL_ID, title, "点按返回时光屿")
                if (Build.VERSION.SDK_INT < 26) b.setDefaults(Notification.DEFAULT_SOUND or Notification.DEFAULT_VIBRATE)
                manager(c).notify(BELL_ID, b.build())
            }
        }
        roundCheck?.let { handler.removeCallbacks(it) }
        roundCheck = null
        val next = if (end > consumed) end else if (rest > consumed) rest else 0L
        val intent = bellIntent(c)
        if (next == 0L) {
            alarm(c).cancel(intent)
            return
        }
        val app = c.applicationContext
        val check = Runnable { fireBell(app) }
        roundCheck = check
        handler.postDelayed(check, (next - now).coerceAtLeast(1L))
        if (precise(c)) {
            try {
                alarm(c).setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, intent)
                return
            } catch (_: SecurityException) { /* Permission changed. Fall back to a regular alarm. */ }
        }
        alarm(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, intent)
    }

    private fun pending(c: Context) = PendingIntent.getBroadcast(c, REMINDER_ID, Intent(c, ReminderReceiver::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    private fun alarm(c: Context) = requireNotNull(c.getSystemService(AlarmManager::class.java))
    private fun precise(c: Context) = Build.VERSION.SDK_INT < 31 || alarm(c).canScheduleExactAlarms()

    private fun schedule(c: Context, dates: List<Long>) {
        val exact = precise(c)
        prefs(c).edit().putString("dates", JSONArray(dates).toString()).putBoolean("precise", exact).apply()
        val next = dates.firstOrNull()
        cancelCheck()
        if (next == null) {
            alarm(c).cancel(pending(c))
            return
        }
        // Use the main loop while the process is awake. Android may batch the
        // fallback alarm. Both paths drain the same timestamps on the main thread.
        val app = c.applicationContext
        val check = Runnable { fire(app) }
        nextCheck = check
        handler.postDelayed(check, (next - System.currentTimeMillis()).coerceAtLeast(1L))
        val intent = pending(c)
        if (exact) {
            try {
                alarm(c).setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, intent)
                return
            } catch (_: SecurityException) {
                // Permission changed between checking access and scheduling.
                prefs(c).edit().putBoolean("precise", false).apply()
            }
        }
        alarm(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, intent)
    }
    private fun notification(c: Context, channel: String, label: String, id: Int): Notification.Builder {
        val b = if (Build.VERSION.SDK_INT >= 26) {
            val level = if (channel == FOCUS) NotificationManager.IMPORTANCE_LOW else NotificationManager.IMPORTANCE_DEFAULT
            if (channel != BELL) manager(c).createNotificationChannel(NotificationChannel(channel, label, level))
            Notification.Builder(c, channel)
        } else Notification.Builder(c)
        val launch = c.packageManager.getLaunchIntentForPackage(c.packageName)
        if (launch != null) b.setContentIntent(PendingIntent.getActivity(c, id, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        return b.setVisibility(Notification.VISIBILITY_PRIVATE).setShowWhen(false)
    }
    // Read the current preference at delivery, including alarms registered before
    // the preference changed and alarms restored after a reboot.
    private fun alert(c: Context, channel: String, label: String, id: Int, title: String, text: String): Notification.Builder {
        val hidden = prefs(c).getBoolean(HIDE_DETAILS, false)
        return notification(c, channel, label, id)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle(if (hidden) "时光屿" else title)
            .setContentText(if (hidden) "打开应用查看提醒" else text)
            .setAutoCancel(true)
    }
    fun fire(c: Context) {
        val store = prefs(c)
        if (!store.getBoolean("enabled", false) || !allowed(c)) return
        val raw = JSONArray(store.getString("dates", "[]") ?: "[]")
        val now = System.currentTimeMillis()
        val dates = (0 until raw.length()).map { raw.getLong(it) }
        if (dates.any { it <= now }) {
            val n = alert(c, TASKS, "待办提醒", REMINDER_ID, "有待办到提醒时间了", "打开时光屿查看").build()
            manager(c).notify(REMINDER_ID, n)
            // This measures submission, not visibility or user acknowledgement.
            store.edit().putLong("lastDue", dates.first())
                .putLong("lastSubmitted", System.currentTimeMillis()).apply()
        }
        schedule(c, dates.filter { it > now })
    }
}

// BOOT_COMPLETED and exact-access grants use the same drain as the alarm.
// Only opted-in users with pending timestamps can produce a notification.
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != "timeisle.ROUND") TimeIsleAlerts.fire(context)
        TimeIsleAlerts.fireBell(context)
    }
}
