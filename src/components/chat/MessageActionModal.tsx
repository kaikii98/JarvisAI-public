import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { radii, spacing, typography } from '@/constants/theme';
import { useColorTheme } from '@/hooks/useColorTheme';
import type { ChatMessage } from '@/types/chat';

type MessageActionModalProps = {
  visible: boolean;
  message: ChatMessage | null;
  onClose: () => void;
  onCopy: (message: ChatMessage) => void;
  onRegenerate: (message: ChatMessage) => void;
  onDelete: (message: ChatMessage) => void;
};

export function MessageActionModal({
  visible,
  message,
  onClose,
  onCopy,
  onRegenerate,
  onDelete,
}: MessageActionModalProps) {
  const theme = useColorTheme();

  if (!message) {
    return null;
  }

  const canRegenerate =
    message.role === 'assistant' && message.status !== 'streaming';

  return (
    <Modal
      animationType="fade"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <Pressable
        accessibilityLabel="关闭消息操作弹窗"
        onPress={onClose}
        style={[styles.overlay, { backgroundColor: theme.colors.overlay }]}
        testID="message-action-overlay"
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.card,
            {
              backgroundColor: theme.colors.card,
              borderColor: theme.colors.cardBorder,
            },
          ]}
        >
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={[styles.title, { color: theme.colors.text }]}>
                消息操作
              </Text>
              <Text
                style={[styles.subtitle, { color: theme.colors.textSecondary }]}
              >
                {message.role === 'assistant'
                  ? '这是一条真实模型回复。'
                  : '选择要执行的操作。'}
              </Text>
            </View>
            <Pressable
              accessibilityLabel="关闭"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onClose}
              style={[
                styles.closeButton,
                {
                  backgroundColor: theme.colors.controlBg,
                  borderColor: theme.colors.cardBorder,
                },
              ]}
              testID="message-action-close"
            >
              <Text style={[styles.closeIcon, { color: theme.colors.text }]}>
                ×
              </Text>
            </Pressable>
          </View>

          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onClose();
                onCopy(message);
              }}
              style={[
                styles.actionPill,
                {
                  backgroundColor: theme.colors.controlBg,
                  borderColor: theme.colors.cardBorder,
                },
              ]}
              testID="message-action-copy"
            >
              <Text style={[styles.actionText, { color: theme.colors.text }]}>
                复制
              </Text>
            </Pressable>

            {canRegenerate ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  onClose();
                  onRegenerate(message);
                }}
                style={[
                  styles.actionPill,
                  {
                    backgroundColor: theme.colors.controlBg,
                    borderColor: theme.colors.cardBorder,
                  },
                ]}
                testID="message-action-regenerate"
              >
                <Text style={[styles.actionText, { color: theme.colors.text }]}>
                  重新生成
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onClose();
                onDelete(message);
              }}
              style={[
                styles.actionPill,
                {
                  backgroundColor: theme.colors.controlBg,
                  borderColor: theme.colors.cardBorder,
                },
              ]}
              testID="message-action-delete"
            >
              <Text style={[styles.actionText, { color: theme.colors.danger }]}>
                删除
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    padding: spacing.xl,
  },
  card: {
    borderRadius: radii.card,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 360,
    padding: spacing.lg,
    width: '100%',
  },
  header: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  headerText: {
    flex: 1,
    gap: 2,
    paddingRight: spacing.sm,
  },
  title: {
    ...typography.subheadline,
    fontWeight: '600',
  },
  subtitle: {
    ...typography.caption,
  },
  closeButton: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  closeIcon: {
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 18,
  },
  actions: {
    gap: spacing.sm,
  },
  actionPill: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  actionText: {
    ...typography.body,
    fontWeight: '500',
  },
});
