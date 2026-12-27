package com.jarvisai.app.updater

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * Android 原生整包更新安装桥接模块。
 *
 * 职责：
 * 1. 读取当前安装包真实的 versionName / versionCode；
 * 2. 流式计算已下载 APK 的 SHA-256（避免大文件读入 JS 内存）；
 * 3. 检查与引导开启“允许安装未知应用”权限；
 * 4. 通过 FileProvider + ACTION_VIEW 调起系统 APK 安装器。
 */
class JarvisApkInstallerModule(
  private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

  private val ioExecutor = Executors.newSingleThreadExecutor()

  override fun getName(): String = "JarvisApkInstaller"

  private fun normalizeFilePath(rawPath: String): File {
    val trimmed = rawPath.trim()
    val cleanPath = if (trimmed.startsWith("file://")) {
      Uri.parse(trimmed).path ?: trimmed.removePrefix("file://")
    } else {
      trimmed
    }
    return File(cleanPath)
  }

  @ReactMethod
  fun getAppVersionInfo(promise: Promise) {
    try {
      val pm = reactContext.packageManager
      val pkgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageInfo(
          reactContext.packageName,
          android.content.pm.PackageManager.PackageInfoFlags.of(0),
        )
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(reactContext.packageName, 0)
      }
      val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        pkgInfo.longVersionCode
      } else {
        @Suppress("DEPRECATION")
        pkgInfo.versionCode.toLong()
      }
      val result = Arguments.createMap().apply {
        putString("versionName", pkgInfo.versionName ?: "")
        putDouble("versionCode", versionCode.toDouble())
      }
      promise.resolve(result)
    } catch (e: Exception) {
      promise.reject("ERR_VERSION_INFO", e.message, e)
    }
  }

  @ReactMethod
  fun canRequestPackageInstalls(promise: Promise) {
    try {
      val allowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        reactContext.packageManager.canRequestPackageInstalls()
      } else {
        true
      }
      promise.resolve(allowed)
    } catch (e: Exception) {
      promise.reject("ERR_INSTALL_PERM_CHECK", e.message, e)
    }
  }

  @ReactMethod
  fun openInstallUnknownAppsSettings(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val intent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:${reactContext.packageName}"),
        ).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        reactContext.startActivity(intent)
        promise.resolve(true)
      } else {
        promise.resolve(true)
      }
    } catch (e: Exception) {
      promise.reject("ERR_OPEN_INSTALL_SETTINGS", e.message, e)
    }
  }

  @ReactMethod
  fun computeFileSha256(filePath: String, promise: Promise) {
    ioExecutor.execute {
      try {
        val file = normalizeFilePath(filePath)
        if (!file.exists() || !file.isFile) {
          promise.reject("ERR_FILE_NOT_FOUND", "APK 文件不存在: ${file.absolutePath}")
          return@execute
        }
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(8192)
        FileInputStream(file).use { input ->
          var read = input.read(buffer)
          while (read != -1) {
            digest.update(buffer, 0, read)
            read = input.read(buffer)
          }
        }
        val hex = digest.digest().joinToString("") { "%02x".format(it) }
        promise.resolve(hex)
      } catch (e: Exception) {
        promise.reject("ERR_SHA256", e.message, e)
      }
    }
  }

  @ReactMethod
  fun installApk(filePath: String, promise: Promise) {
    try {
      val file = normalizeFilePath(filePath)
      if (!file.exists() || !file.isFile) {
        promise.reject("ERR_FILE_NOT_FOUND", "APK 文件不存在: ${file.absolutePath}")
        return
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
        !reactContext.packageManager.canRequestPackageInstalls()
      ) {
        promise.reject("ERR_INSTALL_PERMISSION_DENIED", "未授予安装未知应用权限")
        return
      }
      val authority = "${reactContext.packageName}.fileprovider"
      val contentUri = FileProvider.getUriForFile(reactContext, authority, file)
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(contentUri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      reactContext.startActivity(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("ERR_INSTALL_APK", e.message, e)
    }
  }

  @ReactMethod
  fun getOtaStatus(promise: Promise) {
    try {
      val status = JarvisOtaStore.getOtaStatus(reactContext)
      val map = Arguments.createMap().apply {
        putString("activeOtaId", status["activeOtaId"] as? String)
        putString("activeRuntimeVersion", status["activeRuntimeVersion"] as? String)
        putString("pendingOtaId", status["pendingOtaId"] as? String)
        putString("rolledBackOtaId", status["rolledBackOtaId"] as? String)
        putString("runtimeVersion", status["runtimeVersion"] as? String ?: "")
      }
      promise.resolve(map)
    } catch (e: Exception) {
      promise.reject("ERR_OTA_STATUS", e.message, e)
    }
  }

  @ReactMethod
  fun activateOtaBundle(
    filePath: String,
    otaId: String,
    runtimeVersion: String,
    promise: Promise,
  ) {
    ioExecutor.execute {
      try {
        val file = normalizeFilePath(filePath)
        JarvisOtaStore.activateBundle(reactContext, file.absolutePath, otaId, runtimeVersion)
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("ERR_OTA_ACTIVATE", e.message, e)
      }
    }
  }

  @ReactMethod
  fun confirmOtaBootSuccess(promise: Promise) {
    try {
      JarvisOtaStore.confirmBootSuccess(reactContext)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("ERR_OTA_CONFIRM", e.message, e)
    }
  }

  @ReactMethod
  fun reloadApp(promise: Promise) {
    try {
      val launchIntent = reactContext.packageManager.getLaunchIntentForPackage(reactContext.packageName)
      if (launchIntent == null) {
        promise.reject("ERR_RELOAD_APP", "无法获取应用启动 Intent")
        return
      }
      launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
      reactContext.startActivity(launchIntent)
      promise.resolve(true)
      Runtime.getRuntime().exit(0)
    } catch (e: Exception) {
      promise.reject("ERR_RELOAD_APP", e.message, e)
    }
  }
}
