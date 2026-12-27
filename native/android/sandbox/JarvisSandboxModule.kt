package com.jarvisai.app.sandbox

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableNativeArray
import com.facebook.react.bridge.WritableNativeMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONObject
import java.io.File

/**
 * JarvisAI 原生沙盒桥接模块（纯 Apache-2.0，不含任何 GPLv2 代码或二进制）。
 *
 * 职责：
 * 1. 检测设备主 ABI（x86_64 模拟器 / arm64-v8a 真机）；
 * 2. 检测独立可选 Mini-Linux 插件 APK（cn.trumpcard.jarvis.minilinux）是否安装；
 * 3. 管理 App 私有持久化工作区（filesDir/jarvis-sandbox/workspace）与 env.json；
 * 4. 严格防路径穿越（canonicalPath.startsWith）；
 * 5. 提供标准化 JS Bridge 与前台服务启停控制。
 */
class JarvisSandboxModule(
  private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

  private val sandboxRoot: File by lazy {
    File(reactContext.filesDir, "jarvis-sandbox").apply { mkdirs() }
  }

  private val workspaceDir: File by lazy {
    File(sandboxRoot, "workspace").apply { mkdirs() }
  }

  private val envFile: File by lazy {
    File(sandboxRoot, "env.json")
  }

  private val stopReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (intent?.action == JarvisAgentForegroundService.BROADCAST_AGENT_STOPPED) {
        if (reactContext.hasActiveReactInstance()) {
          reactContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("JarvisSandboxAgentStopped", null)
        }
      }
    }
  }

  override fun getName(): String = "JarvisSandbox"

  override fun initialize() {
    super.initialize()
    ensureWorkspaceInitialized()
    val filter = IntentFilter(JarvisAgentForegroundService.BROADCAST_AGENT_STOPPED)
    ContextCompat.registerReceiver(
      reactContext,
      stopReceiver,
      filter,
      ContextCompat.RECEIVER_NOT_EXPORTED,
    )
  }

  override fun invalidate() {
    try {
      reactContext.unregisterReceiver(stopReceiver)
    } catch (_: IllegalArgumentException) {
      // Receiver may already be unregistered.
    }
    super.invalidate()
  }

  @ReactMethod
  fun getSandboxStatus(promise: Promise) {
    try {
      ensureWorkspaceInitialized()
      val primaryAbi = Build.SUPPORTED_ABIS.firstOrNull() ?: "unknown"
      val supportedAbis = WritableNativeArray().apply {
        Build.SUPPORTED_ABIS.forEach { pushString(it) }
      }
      val pluginInfo = inspectPluginPackage()
      val envJson = readOrCreateEnvJson()

      val result = WritableNativeMap().apply {
        putString("primaryAbi", primaryAbi)
        putArray("supportedAbis", supportedAbis)
        putBoolean("isEmulatorAbi", primaryAbi == "x86_64" || primaryAbi == "x86")
        putString("pluginPackage", PLUGIN_PACKAGE_NAME)
        putBoolean("pluginInstalled", pluginInfo.installed)
        if (pluginInfo.versionName != null) {
          putString("pluginVersion", pluginInfo.versionName)
        } else {
          putNull("pluginVersion")
        }
        putString("workspacePath", workspaceDir.canonicalPath)
        putMap("envConfig", jsonObjectToWritableMap(envJson))
        putBoolean("foregroundServiceRunning", JarvisAgentForegroundService.isRunning)
      }
      promise.resolve(result)
    } catch (e: Exception) {
      promise.reject("SANDBOX_STATUS_ERROR", e.message ?: "Failed to read sandbox status", e)
    }
  }

  @ReactMethod
  fun listWorkspaceFiles(relPath: String, promise: Promise) {
    try {
      ensureWorkspaceInitialized()
      val targetDir = resolveWorkspacePath(relPath)
      if (!targetDir.exists()) {
        promise.reject("NOT_FOUND", "Directory does not exist: $relPath")
        return
      }
      if (!targetDir.isDirectory) {
        promise.reject("NOT_DIRECTORY", "Path is not a directory: $relPath")
        return
      }
      val workspaceRootPath = workspaceDir.canonicalPath
      val entries = targetDir.listFiles()
        ?.sortedWith(compareBy<File>({ !it.isDirectory }, { it.name.lowercase() }))
        ?: emptyList()

      val list = WritableNativeArray()
      for (file in entries) {
        val canonical = file.canonicalPath
        val relative = if (canonical == workspaceRootPath) {
          ""
        } else {
          canonical.removePrefix(workspaceRootPath + File.separator)
        }
        val item = WritableNativeMap().apply {
          putString("name", file.name)
          putString("path", relative.replace(File.separatorChar, '/'))
          putBoolean("isDirectory", file.isDirectory)
          putDouble("size", if (file.isFile) file.length().toDouble() else 0.0)
          putDouble("modifiedAt", file.lastModified().toDouble())
        }
        list.pushMap(item)
      }
      promise.resolve(list)
    } catch (e: SecurityException) {
      promise.reject("PATH_TRAVERSAL", e.message ?: "Path traversal blocked", e)
    } catch (e: Exception) {
      promise.reject("LIST_FILES_ERROR", e.message ?: "Failed to list workspace files", e)
    }
  }

  @ReactMethod
  fun readWorkspaceFile(relPath: String, promise: Promise) {
    try {
      ensureWorkspaceInitialized()
      val target = resolveWorkspacePath(relPath)
      if (!target.exists() || !target.isFile) {
        promise.reject("NOT_FOUND", "File does not exist: $relPath")
        return
      }
      if (target.length() > MAX_READ_BYTES) {
        promise.reject("FILE_TOO_LARGE", "File exceeds 1MB read limit: $relPath")
        return
      }
      val content = target.readText(Charsets.UTF_8)
      promise.resolve(content)
    } catch (e: SecurityException) {
      promise.reject("PATH_TRAVERSAL", e.message ?: "Path traversal blocked", e)
    } catch (e: Exception) {
      promise.reject("READ_FILE_ERROR", e.message ?: "Failed to read workspace file", e)
    }
  }

  @ReactMethod
  fun writeWorkspaceFile(relPath: String, content: String, promise: Promise) {
    try {
      ensureWorkspaceInitialized()
      if (relPath.trim().isEmpty()) {
        promise.reject("INVALID_PATH", "Relative path cannot be empty")
        return
      }
      val target = resolveWorkspacePath(relPath)
      if (target.canonicalPath == workspaceDir.canonicalPath) {
        promise.reject("INVALID_PATH", "Cannot overwrite workspace root directory")
        return
      }
      target.parentFile?.let { parent ->
        if (!parent.exists()) {
          parent.mkdirs()
        }
      }
      val bytes = content.toByteArray(Charsets.UTF_8)
      target.writeBytes(bytes)

      val relative = target.canonicalPath
        .removePrefix(workspaceDir.canonicalPath + File.separator)
        .replace(File.separatorChar, '/')

      val result = WritableNativeMap().apply {
        putBoolean("ok", true)
        putString("path", relative)
        putInt("bytes", bytes.size)
      }
      promise.resolve(result)
    } catch (e: SecurityException) {
      promise.reject("PATH_TRAVERSAL", e.message ?: "Path traversal blocked", e)
    } catch (e: Exception) {
      promise.reject("WRITE_FILE_ERROR", e.message ?: "Failed to write workspace file", e)
    }
  }

  @ReactMethod
  fun execInPlugin(command: String, cwd: String?, promise: Promise) {
    try {
      ensureWorkspaceInitialized()
      val normalizedCommand = command.trim()
      if (normalizedCommand.isEmpty()) {
        promise.reject("INVALID_COMMAND", "Command cannot be empty")
        return
      }
      val safeCwd = resolveWorkspacePath(cwd ?: "")
      val primaryAbi = Build.SUPPORTED_ABIS.firstOrNull() ?: "unknown"
      val pluginInfo = inspectPluginPackage()

      if (!pluginInfo.installed) {
        val result = WritableNativeMap().apply {
          putString("status", "plugin_not_installed")
          putInt("exitCode", -1)
          putString("stdout", "")
          putString(
            "stderr",
            "未安装 Mini-Linux 插件 APK（$PLUGIN_PACKAGE_NAME），请在「Linux 沙盒」页面完成安装引导。",
          )
          putString("pluginPackage", PLUGIN_PACKAGE_NAME)
          putString("primaryAbi", primaryAbi)
          putString("cwd", safeCwd.canonicalPath)
        }
        promise.resolve(result)
        return
      }

      // Phase 1 占位：插件 APK 已安装时，后续 Phase 2 将通过 Binder/AIDL 或受控 Intent 通道下发执行。
      val result = WritableNativeMap().apply {
        putString("status", "plugin_bridge_ready")
        putInt("exitCode", 0)
        putString(
          "stdout",
          "[plugin:$PLUGIN_PACKAGE_NAME abi=$primaryAbi cwd=${safeCwd.canonicalPath}] IPC bridge ready for Phase 2.",
        )
        putString("stderr", "")
        putString("pluginPackage", PLUGIN_PACKAGE_NAME)
        putString("primaryAbi", primaryAbi)
        putString("cwd", safeCwd.canonicalPath)
      }
      promise.resolve(result)
    } catch (e: SecurityException) {
      promise.reject("PATH_TRAVERSAL", e.message ?: "Path traversal blocked", e)
    } catch (e: Exception) {
      promise.reject("EXEC_PLUGIN_ERROR", e.message ?: "Failed to execute in plugin", e)
    }
  }

  @ReactMethod
  fun startAgentForegroundService(taskTitle: String?, promise: Promise) {
    try {
      val intent = Intent(reactContext, JarvisAgentForegroundService::class.java).apply {
        action = JarvisAgentForegroundService.ACTION_START
        putExtra(JarvisAgentForegroundService.EXTRA_TASK_TITLE, taskTitle ?: "JarvisAI 随身编程沙盒运行中")
      }
      ContextCompat.startForegroundService(reactContext, intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("FOREGROUND_SERVICE_ERROR", e.message ?: "Failed to start foreground service", e)
    }
  }

  @ReactMethod
  fun stopAgentForegroundService(promise: Promise) {
    try {
      val intent = Intent(reactContext, JarvisAgentForegroundService::class.java).apply {
        action = JarvisAgentForegroundService.ACTION_STOP
      }
      reactContext.startService(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("FOREGROUND_SERVICE_ERROR", e.message ?: "Failed to stop foreground service", e)
    }
  }

  private fun ensureWorkspaceInitialized() {
    if (!sandboxRoot.exists()) {
      sandboxRoot.mkdirs()
    }
    if (!workspaceDir.exists()) {
      workspaceDir.mkdirs()
    }
    if (!envFile.exists()) {
      val defaultEnv = JSONObject().apply {
        put("schemaVersion", 1)
        put("workspacePath", workspaceDir.canonicalPath)
        put(
          "runtimes",
          JSONObject().apply {
            put("python3", JSONObject().put("available", false).put("version", JSONObject.NULL))
            put("node", JSONObject().put("available", false).put("version", JSONObject.NULL))
            put("git", JSONObject().put("available", false).put("version", JSONObject.NULL))
          },
        )
      }
      envFile.writeText(defaultEnv.toString(2), Charsets.UTF_8)
    }
  }

  private fun readOrCreateEnvJson(): JSONObject {
    ensureWorkspaceInitialized()
    return try {
      JSONObject(envFile.readText(Charsets.UTF_8))
    } catch (_: Exception) {
      JSONObject().put("schemaVersion", 1).put("workspacePath", workspaceDir.canonicalPath)
    }
  }

  private fun resolveWorkspacePath(relPath: String): File {
    val workspaceCanonical = workspaceDir.canonicalFile
    val trimmed = relPath.trim().trimStart('/')
    val candidate = if (trimmed.isEmpty()) {
      workspaceCanonical
    } else {
      File(workspaceCanonical, trimmed).canonicalFile
    }
    val workspacePrefix = workspaceCanonical.path + File.separator
    if (candidate.path != workspaceCanonical.path && !candidate.path.startsWith(workspacePrefix)) {
      throw SecurityException("Path traversal blocked: $relPath")
    }
    return candidate
  }

  private data class PluginInstallInfo(
    val installed: Boolean,
    val versionName: String?,
  )

  private fun inspectPluginPackage(): PluginInstallInfo {
    return try {
      val pm = reactContext.packageManager
      val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageInfo(PLUGIN_PACKAGE_NAME, PackageManager.PackageInfoFlags.of(0))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(PLUGIN_PACKAGE_NAME, 0)
      }
      PluginInstallInfo(installed = true, versionName = info.versionName)
    } catch (_: PackageManager.NameNotFoundException) {
      PluginInstallInfo(installed = false, versionName = null)
    } catch (_: Exception) {
      PluginInstallInfo(installed = false, versionName = null)
    }
  }

  private fun jsonObjectToWritableMap(obj: JSONObject): WritableNativeMap {
    val map = WritableNativeMap()
    val keys = obj.keys()
    while (keys.hasNext()) {
      val key = keys.next()
      when (val value = obj.get(key)) {
        JSONObject.NULL -> map.putNull(key)
        is Boolean -> map.putBoolean(key, value)
        is Int -> map.putInt(key, value)
        is Long -> map.putDouble(key, value.toDouble())
        is Double -> map.putDouble(key, value)
        is String -> map.putString(key, value)
        is JSONObject -> map.putMap(key, jsonObjectToWritableMap(value))
        else -> map.putString(key, value.toString())
      }
    }
    return map
  }

  companion object {
    const val PLUGIN_PACKAGE_NAME = "cn.trumpcard.jarvis.minilinux"
    private const val MAX_READ_BYTES = 1024 * 1024L
  }
}
