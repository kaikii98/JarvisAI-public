import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { spacing, typography } from '@/constants/theme';
import { useColorTheme } from '@/hooks/useColorTheme';
import { formatApkSize } from '@/services/updates/androidAppUpdateService';
import { useAndroidUpdateStore } from '@/stores/androidUpdateStore';

export function AndroidUpdateModal() {
  const theme = useColorTheme();
  const modalVisible = useAndroidUpdateStore((s) => s.modalVisible);
  const phase = useAndroidUpdateStore((s) => s.phase);
  const manifest = useAndroidUpdateStore((s) => s.manifest);
  const isForced = useAndroidUpdateStore((s) => s.isForced);
  const downloadProgress = useAndroidUpdateStore((s) => s.downloadProgress);
  const errorMessage = useAndroidUpdateStore((s) => s.errorMessage);
  const startDownloadAndInstall = useAndroidUpdateStore(
    (s) => s.startDownloadAndInstall,
  );
  const openUnknownSourcesSettings = useAndroidUpdateStore(
    (s) => s.openUnknownSourcesSettings,
  );
  const retryInstallAfterPermission = useAndroidUpdateStore(
    (s) => s.retryInstallAfterPermission,
  );
  const openBrowserFallback = useAndroidUpdateStore(
    (s) => s.openBrowserFallback,
  );
  const dismissModal = useAndroidUpdateStore((s) => s.dismissModal);

  if (!modalVisible || !manifest) {
    return null;
  }

  const sizeText = formatApkSize(manifest.sizeBytes);
  const isDownloading = phase === 'downloading';
  const isPermissionRequired = phase === 'permission-required';

  return (
    <Modal
      animationType="fade"
      onRequestClose={() => {
        if (!isForced && !isDownloading) {
          void dismissModal();
        }
      }}
      transparent
      visible={modalVisible}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.colors.bgElevated,
              borderColor: theme.colors.separator,
            },
          ]}
        >
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.colors.text }]}>
              {isForced ? '发现重要版本更新' : '发现新版本'}
            </Text>
            <Text style={[styles.versionBadge, { color: theme.colors.accent }]}>
              v{manifest.version}
              {sizeText ? ` · ${sizeText}` : ''}
            </Text>
          </View>

          <ScrollView style={styles.changelogScroll}>
            {manifest.changelog.length > 0 ? (
              manifest.changelog.map((line, index) => (
                <Text
                  key={`changelog-${index}`}
                  style={[
                    styles.changelogItem,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  • {line}
                </Text>
              ))
            ) : (
              <Text
                style={[
                  styles.changelogItem,
                  { color: theme.colors.textSecondary },
                ]}
              >
                • 包含稳定性改进与问题修复
              </Text>
            )}
          </ScrollView>

          {isDownloading ? (
            <View style={styles.progressSection}>
              <View
                style={[
                  styles.progressTrack,
                  { backgroundColor: theme.colors.controlBg },
                ]}
              >
                <View
                  style={[
                    styles.progressFill,
                    {
                      backgroundColor: theme.colors.accent,
                      width: `${Math.min(100, Math.max(0, downloadProgress))}%`,
                    },
                  ]}
                />
              </View>
              <Text
                style={[
                  styles.progressText,
                  { color: theme.colors.textSecondary },
                ]}
              >
                正在下载更新包... {downloadProgress}%
              </Text>
            </View>
          ) : null}

          {errorMessage ? (
            <Text style={[styles.errorText, { color: theme.colors.danger }]}>
              {errorMessage}
            </Text>
          ) : null}

          {isPermissionRequired ? (
            <View style={styles.actionsColumn}>
              <Pressable
                accessibilityRole="button"
                onPress={() => void openUnknownSourcesSettings()}
                style={[
                  styles.primaryBtn,
                  { backgroundColor: theme.colors.accent },
                ]}
              >
                <Text style={styles.primaryBtnText}>前往开启「安装未知应用」</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => void retryInstallAfterPermission()}
                style={[
                  styles.secondaryBtn,
                  { backgroundColor: theme.colors.controlBg },
                ]}
              >
                <Text
                  style={[styles.secondaryBtnText, { color: theme.colors.text }]}
                >
                  我已开启，继续安装
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => void openBrowserFallback()}
                style={styles.linkBtn}
              >
                <Text
                  style={[styles.linkBtnText, { color: theme.colors.accent }]}
                >
                  改为浏览器下载安装包
                </Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.actionsRow}>
              {!isForced && !isDownloading ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void dismissModal()}
                  style={[
                    styles.secondaryBtn,
                    styles.flexBtn,
                    { backgroundColor: theme.colors.controlBg },
                  ]}
                >
                  <Text
                    style={[
                      styles.secondaryBtnText,
                      { color: theme.colors.text },
                    ]}
                  >
                    稍后
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                disabled={isDownloading}
                onPress={() => void startDownloadAndInstall()}
                style={[
                  styles.primaryBtn,
                  styles.flexBtn,
                  {
                    backgroundColor: theme.colors.accent,
                    opacity: isDownloading ? 0.6 : 1,
                  },
                ]}
              >
                <Text style={styles.primaryBtnText}>
                  {isDownloading
                    ? `下载中 ${downloadProgress}%`
                    : phase === 'error'
                      ? '重试更新'
                      : '立即更新'}
                </Text>
              </Pressable>
            </View>
          )}

          {phase === 'error' ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void openBrowserFallback()}
              style={styles.linkBtn}
            >
              <Text style={[styles.linkBtnText, { color: theme.colors.accent }]}>
                使用浏览器下载 APK
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.md,
  },
  header: {
    gap: spacing.xs,
  },
  title: {
    ...typography.title2,
    fontWeight: '700',
  },
  versionBadge: {
    ...typography.subheadline,
    fontWeight: '600',
  },
  changelogScroll: {
    maxHeight: 160,
  },
  changelogItem: {
    ...typography.body,
    lineHeight: 22,
    marginBottom: 4,
  },
  progressSection: {
    gap: spacing.xs,
  },
  progressTrack: {
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
  },
  progressText: {
    ...typography.footnote,
  },
  errorText: {
    ...typography.footnote,
    lineHeight: 18,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  actionsColumn: {
    gap: spacing.sm,
  },
  flexBtn: {
    flex: 1,
  },
  primaryBtn: {
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  secondaryBtn: {
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontSize: 15,
    fontWeight: '600',
  },
  linkBtn: {
    alignItems: 'center',
    paddingVertical: 6,
  },
  linkBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
