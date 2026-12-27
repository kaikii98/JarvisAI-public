package com.jarvisai.app.sandbox

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.jarvisai.app.MainActivity
import com.jarvisai.app.R

/**
 * Agent 长任务前台服务（纯 Apache-2.0）。
 *
 * 在沙盒代码执行或长任务推理期间保持进程活跃，并在状态栏展示常驻通知与一键停止按钮。
 */
class JarvisAgentForegroundService : Service() {

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      isRunning = false
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        stopForeground(STOP_FOREGROUND_REMOVE)
      } else {
        @Suppress("DEPRECATION")
        stopForeground(true)
      }
      stopSelf()
      sendBroadcast(Intent(BROADCAST_AGENT_STOPPED).setPackage(packageName))
      return START_NOT_STICKY
    }

    val taskTitle = intent?.getStringExtra(EXTRA_TASK_TITLE)?.takeIf { it.isNotBlank() }
      ?: "JarvisAI 随身编程沙盒运行中"

    ensureNotificationChannel()
    val notification = buildNotification(taskTitle)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(
        NOTIFICATION_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
      )
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
    isRunning = true
    return START_STICKY
  }

  override fun onDestroy() {
    isRunning = false
    super.onDestroy()
  }

  private fun ensureNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (manager.getNotificationChannel(CHANNEL_ID) == null) {
        val channel = NotificationChannel(
          CHANNEL_ID,
          "JarvisAI Agent 执行状态",
          NotificationManager.IMPORTANCE_LOW,
        ).apply {
          description = "保持移动端 Agent 编程与长任务在后台稳定执行"
          setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
      }
    }
  }

  private fun buildNotification(taskTitle: String): Notification {
    val openIntent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val openPendingIntent = PendingIntent.getActivity(
      this,
      0,
      openIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    val stopIntent = Intent(this, JarvisAgentForegroundService::class.java).apply {
      action = ACTION_STOP
    }
    val stopPendingIntent = PendingIntent.getService(
      this,
      1,
      stopIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle("JarvisAI 编程助手")
      .setContentText(taskTitle)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setContentIntent(openPendingIntent)
      .addAction(0, "停止任务", stopPendingIntent)
      .build()
  }

  companion object {
    const val CHANNEL_ID = "jarvis_agent_foreground"
    const val NOTIFICATION_ID = 41001
    const val ACTION_START = "com.jarvisai.app.sandbox.ACTION_START"
    const val ACTION_STOP = "com.jarvisai.app.sandbox.ACTION_STOP"
    const val BROADCAST_AGENT_STOPPED = "com.jarvisai.app.sandbox.AGENT_STOPPED"
    const val EXTRA_TASK_TITLE = "taskTitle"

    @Volatile
    var isRunning: Boolean = false
      private set
  }
}
