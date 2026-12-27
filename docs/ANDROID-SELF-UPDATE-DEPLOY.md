# JarvisAI 安卓端自建整包内更新部署指南

本文档说明如何使用静态域名 `https://dl.trumpcard.cn` 托管 JarvisAI 安卓端更新清单（`latest.json`）与 APK 安装包，以及预留的 Mini-Linux 插件直链目录。

## 1. 目录结构规范

建议在服务器 `/var/www/dl.trumpcard.cn/` 下按如下结构存放发布文件：

```text
/var/www/dl.trumpcard.cn/
└── releases/
    ├── android/
    │   ├── latest.json
    │   ├── JarvisAI-3.2.0-android-release.apk
    │   └── ota/
    │       ├── manifest.json
    │       └── bundles/
    │           └── ota-3.1.0-202612280045.bundle
    └── plugins/
        └── jarvis-minilinux-plugin-v0.1.0-arm64-v8a.apk   # 预留槽位
```

## 2. DNS 解析配置

在域名 DNS 控制台添加一条 A 记录（解析生效后 Caddy 会自动签发 HTTPS 证书）：

- **主机记录**：`dl`
- **记录类型**：`A`
- **记录值**：`<你的 HK 2C2G 服务器公网 IP>`
- **TTL**：默认（如 `600`）

> 请确保服务器防火墙 / 安全组已放行 `80/tcp` 与 `443/tcp`。

## 3. Caddyfile 静态托管片段

将以下配置添加到服务器 `/etc/caddy/Caddyfile` 后重载 Caddy（`sudo systemctl reload caddy`）：

```caddyfile
dl.trumpcard.cn {
    encode gzip zstd

    handle_path /releases/* {
        root * /var/www/dl.trumpcard.cn/releases

        # 清单文件禁用强缓存，确保客户端第一时间感知新版与 OTA 补丁
        @manifest path /android/latest.json /android/ota/manifest.json
        header @manifest Cache-Control "no-cache, no-store, must-revalidate"
        header @manifest Pragma "no-cache"

        # OTA Bundle 长缓存（文件名含 otaId）
        @bundle path /android/ota/bundles/*
        header @bundle Cache-Control "public, max-age=31536000, immutable"

        # APK 安装包允许缓存并明确 MIME 类型
        @apk path *.apk
        header @apk Cache-Control "public, max-age=86400"
        header @apk Content-Type "application/vnd.android.package-archive"

        file_server
    }

    handle {
        respond "Not Found" 404
    }
}
```

## 4. `latest.json` 清单规范

客户端默认请求 `https://dl.trumpcard.cn/releases/android/latest.json`（定义于 [appUpdate.ts](../src/constants/appUpdate.ts)）：

```json
{
  "platform": "android",
  "version": "3.2.0",
  "versionCode": 2,
  "minSupportedVersionCode": 1,
  "forceUpdate": false,
  "changelog": [
    "新增应用内整包自动更新与 SHA-256 校验",
    "修复若干已知稳定性问题"
  ],
  "url": "https://dl.trumpcard.cn/releases/android/JarvisAI-3.2.0-android-release.apk",
  "sha256": "<64位小写十六进制SHA-256>",
  "sizeBytes": 52428800,
  "publishedAt": "2026-12-28T00:00:00.000Z"
}
```

### 字段说明

- `platform`: 固定 `"android"`。
- `version`: 语义化版本号（如 `"3.2.0"`）。
- `versionCode`: 整数，核心升级比较依据（需与 `app.json` 中 `expo.android.versionCode` 递增一致）。
- `minSupportedVersionCode`: 可选整数；本地 `versionCode` 低于该值时触发强制更新。
- `forceUpdate`: 布尔值；为 `true` 时不可点击“稍后”跳过。
- `changelog`: 更新说明数组（也兼容换行分隔字符串）。
- `url`: 必须为 `https://` 开头的 APK 直链。
- `sha256`: APK 完整 SHA-256（小写 64 位十六进制），客户端下载后强制校验。
- `sizeBytes`: 可选文件大小（字节）。
- `publishedAt`: 可选 ISO 8601 发布时间。

## 5. 本地生成 `latest.json`

可使用仓库自带脚本自动计算 APK 的 `sha256` 与 `sizeBytes` 并生成 `latest.json`：

```bash
node scripts/gen-android-update-manifest.mjs \
  --apk ./JarvisAI-3.2.0-android-release.apk \
  --version 3.2.0 \
  --version-code 2 \
  --changelog "新增应用内整包更新|修复已知问题" \
  --out ./latest.json
```

生成后将 APK 与 `latest.json` 上传至服务器 `/var/www/dl.trumpcard.cn/releases/android/` 即可。

## 6. 日常 JS 级 OTA 热更新（方案 B，推荐用于纯 TS/JS/UI 改动）

当不涉及原生权限/依赖变更（`runtimeVersion` 不变）时，直接本地一键导出并上传至 `/var/www/dl.trumpcard.cn/releases/android/ota/`：

```bash
node scripts/build-android-ota.mjs --changelog "优化对话体验|修复已知问题"
scp -r dist/android-ota/bundles dist/android-ota/manifest.json <USER>@<SERVER_HOST>:/var/www/dl.trumpcard.cn/releases/android/ota/
```

客户端安全底线：
- 仅当 `ota/manifest.json` 的 `runtimeVersion` 与当前安装包完全一致时才会下载应用；若发现 `latest.json` 有大版本升级或 `runtimeVersion` 不匹配，弹窗直接引导“前往 GitHub 下载”。
- 仅接受 `https://` 地址并强制校验 `sha256`；新 Bundle 首次启动若未完成挂载确认，下次启动自动回滚至上一个稳定版本或内置 Bundle。

## 7. Mini-Linux 插件直链预留说明

`src/services/sandbox/sandboxBridge.ts` 中已保留 `MINI_LINUX_DIRECT_APK_URL = ''`（默认留空时回退到 GitHub Releases）。
后续将插件 APK 上传到 `/var/www/dl.trumpcard.cn/releases/plugins/jarvis-minilinux-plugin-v0.1.0-arm64-v8a.apk` 后，只需将 `MINI_LINUX_DIRECT_APK_URL` 指向：

`https://dl.trumpcard.cn/releases/plugins/jarvis-minilinux-plugin-v0.1.0-arm64-v8a.apk`
