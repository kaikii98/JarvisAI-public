package com.jarvisai.app.updater

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import java.io.File

/**
 * 安卓端自建 JS OTA 持久化与启动崩溃自动回滚管理器。
 *
 * 状态保存在 SharedPreferences("jarvis_ota_prefs")：
 * - active_bundle_path: 当前生效的本地 JS/HBC Bundle 路径
 * - active_ota_id: 当前激活的补丁 ID
 * - active_runtime_version: 绑定的原生 runtimeVersion（即 versionName）
 * - previous_stable_bundle_path / previous_stable_ota_id: 上一个已确认启动成功的稳定版本
 * - pending_ota_id / pending_boot_attempts: 启动保护；若连续两次未能确认启动成功，自动回滚
 * - rolled_back_ota_id: 记录刚回滚过的坏包 ID，避免前端重复下载
 */
object JarvisOtaStore {
  private const val PREFS_NAME = "jarvis_ota_prefs"
  private const val KEY_ACTIVE_BUNDLE_PATH = "active_bundle_path"
  private const val KEY_ACTIVE_OTA_ID = "active_ota_id"
  private const val KEY_ACTIVE_RUNTIME_VERSION = "active_runtime_version"
  private const val KEY_PREVIOUS_BUNDLE_PATH = "previous_stable_bundle_path"
  private const val KEY_PREVIOUS_OTA_ID = "previous_stable_ota_id"
  private const val KEY_PENDING_OTA_ID = "pending_ota_id"
  private const val KEY_PENDING_BOOT_ATTEMPTS = "pending_boot_attempts"
  private const val KEY_ROLLED_BACK_OTA_ID = "rolled_back_ota_id"

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  fun getCurrentRuntimeVersion(context: Context): String {
    return try {
      val pm = context.packageManager
      val pkgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageInfo(
          context.packageName,
          android.content.pm.PackageManager.PackageInfoFlags.of(0),
        )
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(context.packageName, 0)
      }
      pkgInfo.versionName ?: ""
    } catch (_: Exception) {
      ""
    }
  }

  /**
   * 在 MainApplication 创建 ReactHost 时调用，返回应加载的本地 JS Bundle 路径；
   * 返回 null 表示使用 APK 内置默认 Bundle。
   */
  @JvmStatic
  fun resolveStartupBundlePath(context: Context): String? {
    val sp = prefs(context)
    val currentRuntime = getCurrentRuntimeVersion(context)
    val activeRuntime = sp.getString(KEY_ACTIVE_RUNTIME_VERSION, null)
    val activePath = sp.getString(KEY_ACTIVE_BUNDLE_PATH, null)

    if (activePath.isNullOrBlank()) {
      return null
    }

    // 1. 原生版本升级后，旧 runtimeVersion 的 OTA 自动失效
    if (currentRuntime.isNotBlank() && activeRuntime != currentRuntime) {
      clearAllOtaState(sp)
      return null
    }

    val activeFile = File(activePath)
    if (!activeFile.exists() || !activeFile.isFile) {
      clearAllOtaState(sp)
      return null
    }

    // 2. 启动崩溃自动回滚检查
    val pendingOtaId = sp.getString(KEY_PENDING_OTA_ID, null)
    if (!pendingOtaId.isNullOrBlank()) {
      val attempts = sp.getInt(KEY_PENDING_BOOT_ATTEMPTS, 0) + 1
      if (attempts > 1) {
        // 上次启动未调用 confirmBootSuccess()，判定启动崩溃，回滚到上一个稳定版本或内置 Bundle
        val prevPath = sp.getString(KEY_PREVIOUS_BUNDLE_PATH, null)
        val prevOtaId = sp.getString(KEY_PREVIOUS_OTA_ID, null)
        val prevFileOk = !prevPath.isNullOrBlank() && File(prevPath).isFile

        sp.edit()
          .putString(KEY_ROLLED_BACK_OTA_ID, pendingOtaId)
          .remove(KEY_PENDING_OTA_ID)
          .putInt(KEY_PENDING_BOOT_ATTEMPTS, 0)
          .apply {
            if (prevFileOk) {
              putString(KEY_ACTIVE_BUNDLE_PATH, prevPath)
              putString(KEY_ACTIVE_OTA_ID, prevOtaId)
            } else {
              remove(KEY_ACTIVE_BUNDLE_PATH)
              remove(KEY_ACTIVE_OTA_ID)
            }
          }
          .apply()

        return if (prevFileOk) prevPath else null
      } else {
        sp.edit().putInt(KEY_PENDING_BOOT_ATTEMPTS, attempts).apply()
      }
    }

    return activePath
  }

  fun activateBundle(
    context: Context,
    bundlePath: String,
    otaId: String,
    runtimeVersion: String,
  ) {
    val sp = prefs(context)
    val currentRuntime = getCurrentRuntimeVersion(context)
    if (currentRuntime.isNotBlank() && runtimeVersion != currentRuntime) {
      throw IllegalArgumentException("runtimeVersion 不匹配: $runtimeVersion != $currentRuntime")
    }
    val file = File(bundlePath)
    if (!file.exists() || !file.isFile) {
      throw IllegalArgumentException("OTA Bundle 文件不存在: $bundlePath")
    }

    val otaRoot = File(context.filesDir, "jarvis-ota/bundles").apply { mkdirs() }
    val destFile = File(otaRoot, "${otaId.replace(Regex("[^A-Za-z0-9._-]"), "_")}.bundle")
    if (file.absolutePath != destFile.absolutePath) {
      file.copyTo(destFile, overwrite = true)
    }

    sp.edit()
      .putString(KEY_ACTIVE_BUNDLE_PATH, destFile.absolutePath)
      .putString(KEY_ACTIVE_OTA_ID, otaId)
      .putString(KEY_ACTIVE_RUNTIME_VERSION, runtimeVersion)
      .putString(KEY_PENDING_OTA_ID, otaId)
      .putInt(KEY_PENDING_BOOT_ATTEMPTS, 0)
      .remove(KEY_ROLLED_BACK_OTA_ID)
      .apply()
  }

  fun confirmBootSuccess(context: Context) {
    val sp = prefs(context)
    val activePath = sp.getString(KEY_ACTIVE_BUNDLE_PATH, null)
    val activeOtaId = sp.getString(KEY_ACTIVE_OTA_ID, null)
    val editor = sp.edit()
      .remove(KEY_PENDING_OTA_ID)
      .putInt(KEY_PENDING_BOOT_ATTEMPTS, 0)

    if (!activePath.isNullOrBlank() && !activeOtaId.isNullOrBlank() && File(activePath).isFile) {
      editor
        .putString(KEY_PREVIOUS_BUNDLE_PATH, activePath)
        .putString(KEY_PREVIOUS_OTA_ID, activeOtaId)
    }
    editor.apply()
  }

  fun getOtaStatus(context: Context): Map<String, Any?> {
    val sp = prefs(context)
    return mapOf(
      "activeOtaId" to sp.getString(KEY_ACTIVE_OTA_ID, null),
      "activeRuntimeVersion" to sp.getString(KEY_ACTIVE_RUNTIME_VERSION, null),
      "pendingOtaId" to sp.getString(KEY_PENDING_OTA_ID, null),
      "rolledBackOtaId" to sp.getString(KEY_ROLLED_BACK_OTA_ID, null),
      "runtimeVersion" to getCurrentRuntimeVersion(context),
    )
  }

  private fun clearAllOtaState(sp: SharedPreferences) {
    sp.edit()
      .remove(KEY_ACTIVE_BUNDLE_PATH)
      .remove(KEY_ACTIVE_OTA_ID)
      .remove(KEY_ACTIVE_RUNTIME_VERSION)
      .remove(KEY_PREVIOUS_BUNDLE_PATH)
      .remove(KEY_PREVIOUS_OTA_ID)
      .remove(KEY_PENDING_OTA_ID)
      .remove(KEY_PENDING_BOOT_ATTEMPTS)
      .apply()
  }
}
