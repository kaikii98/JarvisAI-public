const fs = require('node:fs');
const path = require('node:path');
const {
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
} = require('@expo/config-plugins');

const UPDATER_FILES = [
  'JarvisApkInstallerModule.kt',
  'JarvisApkInstallerPackage.kt',
  'JarvisOtaStore.kt',
];

const INSTALL_PERMISSION = 'android.permission.REQUEST_INSTALL_PACKAGES';
const FILE_PROVIDER_NAME = 'androidx.core.content.FileProvider';
const FILE_PROVIDER_AUTHORITY = '${applicationId}.fileprovider';
const FILE_PROVIDER_PATHS_XML = `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <cache-path name="apk_updates" path="updates/" />
    <files-path name="apk_files" path="updates/" />
    <cache-path name="cache_root" path="." />
</paths>
`;
const PACKAGE_IMPORT = 'import com.jarvisai.app.updater.JarvisApkInstallerPackage';
const OTA_STORE_IMPORT = 'import com.jarvisai.app.updater.JarvisOtaStore';
const PACKAGE_REGISTER_CALL = 'add(JarvisApkInstallerPackage())';

/**
 * Copy Kotlin APK installer module and FileProvider paths XML during prebuild.
 */
function withApkInstallerSources(config) {
  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const srcDir = path.join(
        modConfig.modRequest.projectRoot,
        'native',
        'android',
        'updater',
      );
      const destDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        'com',
        'jarvisai',
        'app',
        'updater',
      );
      fs.mkdirSync(destDir, { recursive: true });
      for (const fileName of UPDATER_FILES) {
        const srcFile = path.join(srcDir, fileName);
        if (!fs.existsSync(srcFile)) {
          throw new Error(
            `[withAndroidApkInstaller] Missing template source file: ${srcFile}`,
          );
        }
        fs.copyFileSync(srcFile, path.join(destDir, fileName));
      }

      const xmlDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'xml',
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(xmlDir, 'jarvis_file_provider_paths.xml'),
        FILE_PROVIDER_PATHS_XML,
        'utf8',
      );

      return modConfig;
    },
  ]);
}

/**
 * Idempotently add REQUEST_INSTALL_PACKAGES permission and FileProvider declaration.
 */
function withApkInstallerManifest(config) {
  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;

    if (!Array.isArray(manifest['uses-permission'])) {
      manifest['uses-permission'] = [];
    }
    const hasInstallPerm = manifest['uses-permission'].some(
      (item) => item?.$?.['android:name'] === INSTALL_PERMISSION,
    );
    if (!hasInstallPerm) {
      manifest['uses-permission'].push({
        $: { 'android:name': INSTALL_PERMISSION },
      });
    }

    const application = manifest.application?.[0];
    if (!application) {
      throw new Error(
        '[withAndroidApkInstaller] AndroidManifest.xml is missing <application>.',
      );
    }
    if (!Array.isArray(application.provider)) {
      application.provider = [];
    }

    const existingProvider = application.provider.find(
      (p) =>
        p?.$?.['android:name'] === FILE_PROVIDER_NAME &&
        p?.$?.['android:authorities'] === FILE_PROVIDER_AUTHORITY,
    );

    const providerEntry = {
      $: {
        'android:name': FILE_PROVIDER_NAME,
        'android:authorities': FILE_PROVIDER_AUTHORITY,
        'android:exported': 'false',
        'android:grantUriPermissions': 'true',
      },
      'meta-data': [
        {
          $: {
            'android:name': 'android.support.FILE_PROVIDER_PATHS',
            'android:resource': '@xml/jarvis_file_provider_paths',
          },
        },
      ],
    };

    if (existingProvider) {
      existingProvider.$ = providerEntry.$;
      existingProvider['meta-data'] = providerEntry['meta-data'];
    } else {
      application.provider.push(providerEntry);
    }

    // 禁用 expo-updates 原生宿主拦截，确保自建 JarvisOtaStore 的 jsBundleFilePath 生效
    if (!Array.isArray(application['meta-data'])) {
      application['meta-data'] = [];
    }
    const updatesEnabledMeta = application['meta-data'].find(
      (m) => m?.$?.['android:name'] === 'expo.modules.updates.ENABLED',
    );
    if (updatesEnabledMeta) {
      updatesEnabledMeta.$['android:value'] = 'false';
    } else {
      application['meta-data'].push({
        $: {
          'android:name': 'expo.modules.updates.ENABLED',
          'android:value': 'false',
        },
      });
    }

    return modConfig;
  });
}

/**
 * Idempotently register JarvisApkInstallerPackage() in MainApplication.kt.
 */
function withApkInstallerMainApplication(config) {
  return withMainApplication(config, (modConfig) => {
    let contents = modConfig.modResults.contents;

    if (!contents.includes(PACKAGE_IMPORT)) {
      const anchor = 'import expo.modules.ExpoReactHostFactory';
      if (contents.includes(anchor)) {
        contents = contents.replace(anchor, `${anchor}\n${PACKAGE_IMPORT}`);
      } else if (/^import\s+/m.test(contents)) {
        contents = contents.replace(
          /^import\s+/m,
          `${PACKAGE_IMPORT}\nimport `,
        );
      } else {
        contents = contents.replace(
          /^(package\s+[^\n]+\n)/,
          `$1\n${PACKAGE_IMPORT}\n`,
        );
      }
    }

    if (!contents.includes('JarvisApkInstallerPackage()')) {
      const applyRegex = /(PackageList\(this\)\.packages\.apply\s*\{)/;
      if (!applyRegex.test(contents)) {
        throw new Error(
          '[withAndroidApkInstaller] Could not find PackageList(this).packages.apply block in MainApplication.kt',
        );
      }
      contents = contents.replace(
        applyRegex,
        `$1\n          ${PACKAGE_REGISTER_CALL}`,
      );
    }

    if (!contents.includes(OTA_STORE_IMPORT)) {
      contents = contents.replace(
        PACKAGE_IMPORT,
        `${PACKAGE_IMPORT}\n${OTA_STORE_IMPORT}`,
      );
    }

    if (!contents.includes('JarvisOtaStore.resolveStartupBundlePath')) {
      const hostRegex = /(ExpoReactHostFactory\.getDefaultReactHost\s*\(\s*context\s*=\s*applicationContext\s*,)/;
      if (hostRegex.test(contents)) {
        contents = contents.replace(
          hostRegex,
          `$1\n      jsBundleFilePath = JarvisOtaStore.resolveStartupBundlePath(applicationContext),`,
        );
      }
    }

    modConfig.modResults.contents = contents;
    return modConfig;
  });
}

function withAndroidApkInstaller(config) {
  let result = config;
  result = withApkInstallerSources(result);
  result = withApkInstallerManifest(result);
  result = withApkInstallerMainApplication(result);
  return result;
}

module.exports = withAndroidApkInstaller;
