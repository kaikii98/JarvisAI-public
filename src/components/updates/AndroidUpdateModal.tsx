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
  const majorRelease = useAndroidUpdateStore((s) => s.majorRelease);
  const otaManifest = useAndroidUpdateStore((s) => s.otaManifest);
  const isForced = useAndroidUpdateStore((s) => s.isForced);
  const downloadProgress = useAndroidUpdateStore((s) => s.downloadProgress);
  const errorMessage = useAndroidUpdateStore((s) => s.errorMessage);
  const applyOtaUpdate = useAndroidUpdateStore((s) => s.applyOtaUpdate);
  const restartForOta = useAndroidUpdateStore((s) => s.restartForOta);
  const openMajorDownloadPage = useAndroidUpdateStore(
    (s) => s.openMajorDownloadPage,
  );
  const dismissModal = useAndroidUpdateStore((s) => s.dismissModal);

  if (!modalVisible || (!majorRelease && !otaManifest)) {
    return null;
  }

  const isMajor = Boolean(majorRelease);
  const isDownloading = phase === 'ota-downloading';
  const isOtaReady = phase === 'ota-ready';

  const title = isMajor
    ? isForced
      ? '发现重要版本更新'
      : '发现新版本（原生整包）'
    : isOtaReady
      ? '热更新已就绪'
      : '发现轻量热更新';

  const versionLabel = isMajor
    ? `v${majorRelease?.version ?? ''}`
    : `${otaManifest?.version ?? ''}（补丁 ${otaManifest?.otaId ?? ''}）`;

  const sizeText = formatApkSize(
    isMajor ? majorRelease?.sizeBytes : otaManifest?.sizeBytes,
  );

  const changelog = isMajor
    ? (majorRelease?.changelog ?? [])
    : (otaManifest?.changelog ?? []);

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
              {title}
            </Text>
            <Text style={[styles.versionBadge, { color: theme.colors.accent }]}>
              {versionLabel}
              {sizeText ? ` · ${sizeText}` : ''}
            </Text>
          </View>

          <ScrollView style={styles.changelogScroll}>
            {changelog.length > 0 ? (
              changelog.map((line, index) => (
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
                正在下载并校验补丁... {downloadProgress}%
              </Text>
            </View>
          ) : null}

          {errorMessage ? (
            <Text style={[styles.errorText, { color: theme.colors.danger }]}>
              {errorMessage}
            </Text>
          ) : null}

          {isMajor ? (
            <View style={styles.actionsRow}>
              {!isForced ? (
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
                onPress={() => void openMajorDownloadPage()}
                style={[
                  styles.primaryBtn,
                  styles.flexBtn,
                  { backgroundColor: theme.colors.accent },
                ]}
              >
                <Text style={styles.primaryBtnText}>前往 GitHub 下载</Text>
              </Pressable>
            </View>
          ) : isOtaReady ? (
            <View style={styles.actionsRow}>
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
                  稍后重启
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => void restartForOta()}
                style={[
                  styles.primaryBtn,
                  styles.flexBtn,
                  { backgroundColor: theme.colors.accent },
                ]}
              >
                <Text style={styles.primaryBtnText}>立即重启生效</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.actionsRow}>
              {!isDownloading ? (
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
                onPress={() => void applyOtaUpdate()}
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
                      : '立即热更新'}
                </Text>
              </Pressable>
            </View>
          )}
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
});
