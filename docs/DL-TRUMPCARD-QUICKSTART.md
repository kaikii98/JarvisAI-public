# `dl.trumpcard.cn` 上线与发版速查手册

> 配套文档：[ANDROID-SELF-UPDATE-DEPLOY.md](./ANDROID-SELF-UPDATE-DEPLOY.md)

---

## 一、首次上线 3 步走

### 第 1 步：添加 DNS 解析

前往域名控制台，为 `trumpcard.cn` 添加一条 `A` 记录：

| 主机记录 | 记录类型 | 记录值 | TTL |
| :--- | :--- | :--- | :--- |
| `dl` | `A` | `<HK 2C2G 服务器公网 IP>` | `600` |

> 确保服务器安全组 / 防火墙已放行 `80/tcp` 与 `443/tcp`（Caddy 自动申请 HTTPS 证书需要）。

---

### 第 2 步：服务器端配置 Caddy

1. 登录 HK 2C2G 服务器，创建静态托管目录：

```bash
sudo mkdir -p /var/www/dl.trumpcard.cn/releases/android
sudo mkdir -p /var/www/dl.trumpcard.cn/releases/plugins
sudo chown -R $USER:$USER /var/www/dl.trumpcard.cn
```

2. 在 `/etc/caddy/Caddyfile` 中追加以下站点配置：

```caddyfile
dl.trumpcard.cn {
    encode gzip zstd

    handle_path /releases/* {
        root * /var/www/dl.trumpcard.cn/releases

        # 清单文件禁用强缓存，保证客户端第一时间拉到最新版本
        @manifest path /android/latest.json
        header @manifest Cache-Control "no-cache, no-store, must-revalidate"
        header @manifest Pragma "no-cache"

        # APK 允许缓存并显式声明 MIME 类型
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

3. 校验并重载 Caddy：

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

---

### 第 3 步：生成 `latest.json` 并上传

1. 确保 `app.json` 中的版本号与 `versionCode` 已递增（例如 `version: "3.2.0"`、`android.versionCode: 2`），从 GitHub Actions 下载构建好的 Release APK（如 `JarvisAI-3.2.0-android-release.apk`）。

2. 在本地仓库根目录运行脚本自动计算 `sha256` 与 `sizeBytes` 并生成 `latest.json`：

```bash
node scripts/gen-android-update-manifest.mjs \
  --apk ./JarvisAI-3.2.0-android-release.apk \
  --version 3.2.0 \
  --version-code 2 \
  --changelog "新增应用内整包自动更新|修复若干已知问题" \
  --out ./latest.json
```

> 如需强制更新，可额外加上 `--force` 或 `--min-supported <最低versionCode>`。

3. 将 APK 和 `latest.json` 上传到服务器：

```bash
scp ./JarvisAI-3.2.0-android-release.apk ./latest.json \
  <你的服务器用户名>@<HK_2C2G_IP>:/var/www/dl.trumpcard.cn/releases/android/
```

4. 验证上线是否成功：

```bash
curl -fsSL https://dl.trumpcard.cn/releases/android/latest.json
```

能正常返回 JSON 且 `Cache-Control` 为 `no-cache, no-store, must-revalidate` 即完成上线。

---

## 二、后续日常发版流程

1. 修改 `app.json` 的 `expo.version` 与 `expo.android.versionCode`（每次发版 `+1`）。
2. 提交代码并触发 GitHub Actions `Build Android APK` 下载新 APK。
3. 运行 `node scripts/gen-android-update-manifest.mjs ...` 生成新的 `latest.json`。
4. 用 `scp` 把新 APK 和新 `latest.json` 覆盖上传到 `/var/www/dl.trumpcard.cn/releases/android/`。

---

## 三、预留：Mini-Linux 插件直链上线

当需要启用同域名插件直链时：

1. 将插件 APK 上传至服务器预留目录：
   ```bash
   scp ./jarvis-minilinux-plugin-v0.1.0-arm64-v8a.apk \
     <你的服务器用户名>@<HK_2C2G_IP>:/var/www/dl.trumpcard.cn/releases/plugins/
   ```
2. 将 `src/services/sandbox/sandboxBridge.ts` 中的 `MINI_LINUX_DIRECT_APK_URL` 改为：
   ```ts
   export const MINI_LINUX_DIRECT_APK_URL =
     'https://dl.trumpcard.cn/releases/plugins/jarvis-minilinux-plugin-v0.1.0-arm64-v8a.apk';
   ```
