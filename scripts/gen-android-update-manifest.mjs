#!/usr/bin/env node

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const DEFAULT_BASE_URL = 'https://dl.trumpcard.cn';

function printUsage() {
  console.log(`用法:
  node scripts/gen-android-update-manifest.mjs \\
    --apk <APK文件路径> \\
    --version <版本号,如 3.2.0> \\
    --version-code <整数,如 2> \\
    [--changelog "修复若干问题|优化更新体验"] \\
    [--url <APK完整HTTPS地址>] \\
    [--min-supported <最低支持versionCode>] \\
    [--force] \\
    [--out <输出latest.json路径>]`);
}

function parseArgs(argv) {
  const args = {
    apk: '',
    version: '',
    versionCode: 0,
    changelog: [],
    url: '',
    minSupported: undefined,
    force: false,
    out: 'latest.json',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    switch (flag) {
      case '--apk':
        args.apk = next ?? '';
        i += 1;
        break;
      case '--version':
        args.version = next ?? '';
        i += 1;
        break;
      case '--version-code':
        args.versionCode = Number.parseInt(next ?? '', 10);
        i += 1;
        break;
      case '--changelog':
        if (next) {
          for (const line of next.split('|')) {
            const trimmed = line.trim();
            if (trimmed.length > 0) {
              args.changelog.push(trimmed);
            }
          }
        }
        i += 1;
        break;
      case '--url':
        args.url = next ?? '';
        i += 1;
        break;
      case '--min-supported':
        args.minSupported = Number.parseInt(next ?? '', 10);
        i += 1;
        break;
      case '--force':
        args.force = true;
        break;
      case '--out':
        args.out = next ?? 'latest.json';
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

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.apk || !args.version || !Number.isInteger(args.versionCode) || args.versionCode <= 0) {
    printUsage();
    process.exit(1);
  }

  const apkPath = path.resolve(args.apk);
  if (!fs.existsSync(apkPath)) {
    throw new Error(`找不到 APK 文件: ${apkPath}`);
  }
  const stat = fs.statSync(apkPath);
  if (!stat.isFile()) {
    throw new Error(`目标不是文件: ${apkPath}`);
  }

  const cleanVersion = args.version.trim().replace(/^v/i, '');
  const apkFileName = path.basename(apkPath);
  const downloadUrl = args.url.trim()
    ? args.url.trim()
    : `${DEFAULT_BASE_URL}/releases/android/${apkFileName}`;

  if (!downloadUrl.startsWith('https://')) {
    throw new Error(`下载地址必须以 https:// 开头: ${downloadUrl}`);
  }

  const sha256 = computeFileSha256Sync(apkPath);
  const manifest = {
    platform: 'android',
    version: cleanVersion,
    versionCode: args.versionCode,
    ...(Number.isInteger(args.minSupported) && args.minSupported > 0
      ? { minSupportedVersionCode: args.minSupported }
      : {}),
    forceUpdate: args.force,
    changelog:
      args.changelog.length > 0
        ? args.changelog
        : ['包含稳定性改进与问题修复'],
    url: downloadUrl,
    sha256,
    sizeBytes: stat.size,
    publishedAt: new Date().toISOString(),
  };

  const outPath = path.resolve(args.out);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  console.log(`已生成更新清单: ${outPath}`);
  console.log(JSON.stringify(manifest, null, 2));
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
