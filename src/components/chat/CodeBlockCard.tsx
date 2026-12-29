import { useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { HtmlPreviewModal, HTML_PREVIEW_ACCENT } from '@/components/chat/HtmlPreviewModal';
import { radii, spacing, typography } from '@/constants/theme';
import { useColorTheme } from '@/hooks/useColorTheme';
import { copyToClipboard } from '@/utils/clipboard';

export const CODE_BLOCK_COLLAPSE_LINE_THRESHOLD = 8;

const MONOSPACE_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export type CodeBlockCardProps = {
  code: string;
  language?: string | null;
  /** 可选文件名标签（优先于 language 显示，如 index.html） */
  fileName?: string | null;
  /** 沙盒写入的代码 / 文件内容：无论多少行，默认一律折叠 */
  isSandbox?: boolean;
  /** 覆盖默认折叠状态（主要用于测试或特定场景） */
  defaultExpanded?: boolean;
  /** 自定义复制回调（默认调用 copyToClipboard） */
  onCopy?: (code: string) => void | Promise<boolean | void>;
  /** 自定义预览回调（未传且为 HTML 时内置打开 HtmlPreviewModal） */
  onPreviewHtml?: (html: string) => void;
  testID?: string;
};

export function countCodeLines(code: string): number {
  if (!code) return 0;
  const normalized = code.replace(/\r\n/g, '\n');
  const trimmedEnd = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  if (!trimmedEnd) return 0;
  return trimmedEnd.split('\n').length;
}

export function isHtmlCodeBlock(language?: string | null, fileName?: string | null): boolean {
  const lang = (language || '').trim().toLowerCase();
  if (lang === 'html' || lang === 'htm') return true;
  const name = (fileName || '').trim().toLowerCase();
  return name.endsWith('.html') || name.endsWith('.htm');
}

export function shouldDefaultCollapseCode(opts: {
  lineCount: number;
  isSandbox?: boolean;
}): boolean {
  if (opts.isSandbox) return true;
  return opts.lineCount > CODE_BLOCK_COLLAPSE_LINE_THRESHOLD;
}

/**
 * 可折叠代码块卡片：
 * - 沙盒代码：无论多少行默认折叠；
 * - 普通代码块：> 8 行默认折叠，<= 8 行默认展开；
 * - 折叠态按需渲染，不渲染完整代码正文，避免超长脚本拖慢滚动；
 * - 支持复制、展开/收起，以及 HTML 代码的 #0F766E 主强调色「预览」按钮。
 */
export function CodeBlockCard({
  code,
  language,
  fileName,
  isSandbox = false,
  defaultExpanded,
  onCopy,
  onPreviewHtml,
  testID = 'code-block-card',
}: CodeBlockCardProps) {
  const theme = useColorTheme();
  const lineCount = useMemo(() => countCodeLines(code), [code]);
  const initialExpanded =
    defaultExpanded !== undefined
      ? defaultExpanded
      : !shouldDefaultCollapseCode({ lineCount, isSandbox });

  const [expanded, setExpanded] = useState(initialExpanded);
  const [copied, setCopied] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  const label = (fileName || language || '').trim() || 'code';
  const showPreview = isHtmlCodeBlock(language, fileName);

  const handleCopy = async () => {
    try {
      if (onCopy) {
        await onCopy(code);
      } else {
        await copyToClipboard(code);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // 忽略剪贴板异常
    }
  };

  const handlePreview = () => {
    if (onPreviewHtml) {
      onPreviewHtml(code);
      return;
    }
    setPreviewOpen(true);
  };

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.codeBg,
          borderColor: theme.colors.cardBorder,
        },
      ]}
      testID={testID}
    >
      <View
        style={[
          styles.header,
          expanded && {
            borderBottomColor: theme.colors.separator,
            borderBottomWidth: StyleSheet.hairlineWidth,
          },
        ]}
      >
        <View style={styles.metaLeft}>
          <Text
            numberOfLines={1}
            style={[styles.langLabel, { color: theme.colors.text }]}
            testID={`${testID}-label`}
          >
            {label}
          </Text>
          <Text
            style={[styles.lineCount, { color: theme.colors.textSecondary }]}
            testID={`${testID}-lines`}
          >
            {lineCount} 行
          </Text>
        </View>

        <View style={styles.actionsRight}>
          {showPreview ? (
            <Pressable
              accessibilityLabel={`预览 ${label}`}
              accessibilityRole="button"
              hitSlop={6}
              onPress={handlePreview}
              style={({ pressed }) => [
                styles.actionBtn,
                styles.previewBtn,
                { backgroundColor: HTML_PREVIEW_ACCENT },
                pressed && styles.pressed,
              ]}
              testID={`${testID}-preview`}
            >
              <Text style={styles.previewBtnText}>预览</Text>
            </Pressable>
          ) : null}

          <Pressable
            accessibilityLabel={`复制 ${label} 代码`}
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => {
              void handleCopy();
            }}
            style={({ pressed }) => [
              styles.actionBtn,
              {
                backgroundColor: theme.colors.controlBg,
                borderColor: theme.colors.cardBorder,
              },
              pressed && styles.pressed,
            ]}
            testID={`${testID}-copy`}
          >
            <Text style={[styles.actionBtnText, { color: theme.colors.textSecondary }]}>
              {copied ? '已复制' : '复制'}
            </Text>
          </Pressable>

          <Pressable
            accessibilityLabel={expanded ? `收起 ${label} 代码` : `展开 ${label} 代码`}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            hitSlop={6}
            onPress={() => setExpanded((prev) => !prev)}
            style={({ pressed }) => [
              styles.actionBtn,
              {
                backgroundColor: theme.colors.controlBg,
                borderColor: theme.colors.cardBorder,
              },
              pressed && styles.pressed,
            ]}
            testID={`${testID}-toggle`}
          >
            <Text style={[styles.actionBtnText, { color: theme.colors.text }]}>
              {expanded ? '收起' : '展开'}
            </Text>
          </Pressable>
        </View>
      </View>

      {expanded ? (
        <ScrollView
          directionalLockEnabled
          nestedScrollEnabled
          showsVerticalScrollIndicator
          style={styles.verticalScroll}
          testID={`${testID}-body`}
        >
          <ScrollView
            directionalLockEnabled
            horizontal
            nestedScrollEnabled
            showsHorizontalScrollIndicator
            style={styles.horizontalScroll}
          >
            <Text selectable style={[styles.codeText, { color: theme.colors.text }]}>
              {code}
            </Text>
          </ScrollView>
        </ScrollView>
      ) : null}

      {showPreview && !onPreviewHtml ? (
        <HtmlPreviewModal
          html={code}
          onClose={() => setPreviewOpen(false)}
          title={label === 'html' ? 'HTML 网页预览' : label}
          visible={previewOpen}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radii.small,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 40,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    gap: spacing.sm,
  },
  metaLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    minWidth: 0,
  },
  langLabel: {
    ...typography.caption,
    fontFamily: MONOSPACE_FONT,
    fontWeight: '700',
    flexShrink: 1,
  },
  lineCount: {
    ...typography.caption,
    flexShrink: 0,
  },
  actionsRight: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 0,
    gap: 6,
  },
  actionBtn: {
    alignItems: 'center',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    minHeight: 26,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  actionBtnText: {
    ...typography.caption,
    fontWeight: '600',
  },
  previewBtn: {
    borderWidth: 0,
  },
  previewBtnText: {
    ...typography.caption,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  verticalScroll: {
    maxHeight: 360,
    padding: spacing.md,
  },
  horizontalScroll: {
    flexGrow: 0,
  },
  codeText: {
    fontFamily: MONOSPACE_FONT,
    fontSize: 13.5,
    lineHeight: 20,
  },
  pressed: {
    opacity: 0.65,
  },
});
