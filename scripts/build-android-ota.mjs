#!/usr/bin/env node

import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const DEFAULT_OTA_BASE_URL = 'https://dl.trumpcard.cn/releases/android/ota';

function printUsage() {
  console.log(`用法:
  node scripts/build-android-ota.mjs \\
    [--changelog "修复某问题|优化页面响应"] \\
    [--ota-id <自定义补丁ID,默认自动生成>] \\
    [--patch-version <展示版本号,默认 <runtimeVersion>+ota.<timestamp>>] \\
    [--base-url <https://dl.trumpcard.cn/releases/android/ota>] \\
    [--out-dir <输出目录,默认 dist/android-ota>]`);
}

function parseArgs(argv) {
  const args = {
    changelog: [],
    otaId: '',
    patchVersion: '',
    baseUrl: DEFAULT_OTA_BASE_URL,
    outDir: 'dist/android-ota',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    switch (flag) {
      case '--changelog':
        if (next) {
          for (const item of next.split('|')) {
            const trimmed = item.trim();
            if (trimmed.length > 0) {
              args.changelog.push(trimmed);
            }
          }
        }
        i += 1;
        break;
      case '--ota-id':
        args.otaId = (next ?? '').trim();
        i += 1;
        break;
      case '--patch-version':
        args.patchVersion = (next ?? '').trim();
        i += 1;
        break;
      case '--base-url':
        args.baseUrl = (next ?? DEFAULT_OTA_BASE_URL).trim().replace(/\/$/, '');
        i += 1;
        break;
      case '--out-dir':
        args.outDir = (next ?? 'dist/android-ota').trim();
        i += 1;
        break;
      case '--help':
      case '-h':
        printUsage();
        process.exit(0);
        break;
      default:
        throw new Error(`未知参数: ${flag}`);
    }
  }
  return args;
}

function computeFileSha256Sync(filePath) {
  const hash = createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buffer = Buffer.allocUnsafe(64 * 1024);
  try {
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').toLowerCase();
}

function findExportedAndroidBundle(exportDir) {
  const jsDir = path.join(exportDir, '_expo', 'static', 'js');
  if (!fs.existsSync(jsDir)) {
    throw new Error(`未找到导出的 JS 目录: ${jsDir}`);
  }
  const androidSubDir = path.join(jsDir, 'android');
  if (fs.existsSync(androidSubDir)) {
    const subFiles = fs.readdirSync(androidSubDir);
    const subHbc = subFiles.find((f) => f.endsWith('.hbc'));
    if (subHbc) {
      return path.join(androidSubDir, subHbc);
    }
    const subJs = subFiles.find((f) => f.endsWith('.js'));
    if (subJs) {
      return path.join(androidSubDir, subJs);
    }
  }
  const files = fs.readdirSync(jsDir);
  const hbc = files.find((f) => f.startsWith('android-') && f.endsWith('.hbc'));
  if (hbc) {
    return path.join(jsDir, hbc);
  }
  const js = files.find((f) => f.startsWith('android-') && f.endsWith('.js'));
  if (js) {
    return path.join(jsDir, js);
  }
  throw new Error(`在 ${jsDir} 中未找到 android-*.hbc 或 android/*.hbc`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.baseUrl.startsWith('https://')) {
    throw new Error(`base-url 必须以 https:// 开头: ${args.baseUrl}`);
  }

  const rootDir = process.cwd();
  const appJsonPath = path.join(rootDir, 'app.json');
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  const runtimeVersion = String(appJson?.expo?.version ?? '').trim();
  if (!runtimeVersion) {
    throw new Error('app.json 缺少 expo.version，无法锁定 runtimeVersion');
  }

  const stamp = new Date()
    .toISOString()
    .replace(/[-:T.Z]/g, '')
    .slice(0, 12);
  const otaId = args.otaId || `ota-${runtimeVersion}-${stamp}`;
  const patchVersion = args.patchVersion || `${runtimeVersion}+${stamp}`;

  const outDir = path.resolve(rootDir, args.outDir);
  const tmpExportDir = path.join(outDir, '_tmp_export');
  const bundlesDir = path.join(outDir, 'bundles');

  fs.rmSync(tmpExportDir, { recursive: true, force: true });
  fs.mkdirSync(bundlesDir, { recursive: true });

  console.log(`[build-android-ota] 正在导出 Android JS Bundle (runtimeVersion=${runtimeVersion})...`);
  execSync(
    `npx expo export --platform android --output-dir "${tmpExportDir}"`,
    { stdio: 'inherit', cwd: rootDir },
  );

  const exportedBundle = findExportedAndroidBundle(tmpExportDir);
  const targetBundleName = `${otaId}.bundle`;
  const targetBundlePath = path.join(bundlesDir, targetBundleName);
  fs.copyFileSync(exportedBundle, targetBundlePath);
  fs.rmSync(tmpExportDir, { recursive: true, force: true });

  const stat = fs.statSync(targetBundlePath);
  const sha256 = computeFileSha256Sync(targetBundlePath);

  const manifest = {
    platform: 'android',
    runtimeVersion,
    otaId,
    version: patchVersion,
    changelog:
      args.changelog.length > 0
        ? args.changelog
        : ['日常功能优化与问题修复'],
    bundleUrl: `${args.baseUrl}/bundles/${targetBundleName}`,
    sha256,
    sizeBytes: stat.size,
    publishedAt: new Date().toISOString(),
  };

  const manifestPath = path.join(outDir, 'manifest.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  console.log('\n[build-android-ota] 打包完成！');
  console.log(`- 补丁清单: ${manifestPath}`);
  console.log(`- Bundle 文件: ${targetBundlePath} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
  console.log('\n上传到服务器的最简命令:');
  console.log(
    `scp -r "${path.relative(rootDir, outDir)}/bundles" "${path.relative(rootDir, outDir)}/manifest.json" <USER>@<SERVER_HOST>:/var/www/dl.trumpcard.cn/releases/android/ota/`,
  );
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
