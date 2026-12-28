import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  LayoutAnimation,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Card } from '@/components/ui';
import { radii, spacing, typography } from '@/constants/theme';
import { useColorTheme } from '@/hooks/useColorTheme';
import {
  AuthError,
  jarvisHubClient,
  useCloudSession,
  type CloudLedgerItem,
} from '@/services/auth/authClient';

const ACCENT_TEAL = '#0F766E';
const PAGE_SIZE = 15;

function formatCredits(value: number | undefined | null): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return '0';
  return num.toFixed(2).replace(/\.?0+$/, '');
}

function formatLedgerTime(iso: string | undefined | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface CloudCreditsLedgerCardProps {
  /** 外部点击顶部刷新时递增，用于在展开状态下重新拉取明细。 */
  refreshKey?: number;
}

/**
 * 成本页「积分消耗明细」独立可折叠区块。
 *
 * - 默认折叠，点击头部平滑展开/收起；
 * - 展开后复用 `jarvisHubClient.getLedger` 拉取 JarvisHub 云端积分流水；
 * - 未登录、加载中、空列表、请求失败均提供清晰轻量状态提示。
 */
export function CloudCreditsLedgerCard({
  refreshKey = 0,
}: CloudCreditsLedgerCardProps) {
  const theme = useColorTheme();
  const cloud = useCloudSession();

  const [expanded, setExpanded] = useState(false);
  const [items, setItems] = useState<CloudLedgerItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadPage = useCallback(async (offset: number, append: boolean) => {
    if (!jarvisHubClient.getSnapshot().loggedIn) {
      return;
    }
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
    }
    setErrorMsg(null);
    try {
      const res = await jarvisHubClient.getLedger(PAGE_SIZE, offset);
      setTotal(Number(res.total ?? res.items.length));
      setItems((prev) => (append ? [...prev, ...res.items] : res.items));
      setLoadedOnce(true);
    } catch (err) {
      setErrorMsg(
        err instanceof AuthError ? err.message : '加载积分消耗明细失败，请稍后重试。',
      );
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  // 登录态切换为登出时重置缓存
  useEffect(() => {
    if (!cloud.loggedIn) {
      setItems([]);
      setTotal(0);
      setLoadedOnce(false);
      setErrorMsg(null);
    }
  }, [cloud.loggedIn]);

  // 首次展开或外部刷新时拉取
  useEffect(() => {
    if (!expanded || !cloud.loggedIn) {
      return;
    }
    if (!loadedOnce || refreshKey > 0) {
      void loadPage(0, false);
    }
  }, [expanded, cloud.loggedIn, loadedOnce, refreshKey, loadPage]);

  const toggleExpanded = () => {
    try {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    } catch {
      // Jest 或不支持 LayoutAnimation 的环境静默忽略
    }
    setExpanded((prev) => !prev);
  };

  const netDeltaSummary = useMemo(() => {
    if (!cloud.loggedIn) {
      return '未登录';
    }
    if (!loadedOnce) {
      return cloud.quota
        ? `余 ${formatCredits(cloud.quota.balance_credits)} 积分`
        : '查看明细';
    }
    if (items.length === 0) {
      return '0 笔';
    }
    const consumed = items
      .filter((it) => it.delta_credits < 0)
      .reduce((acc, it) => acc + Math.abs(it.delta_credits), 0);
    return consumed > 0
      ? `近期 ${items.length} 笔 · -${formatCredits(consumed)}`
      : `近期 ${items.length} 笔`;
  }, [cloud.loggedIn, cloud.quota, items, loadedOnce]);

  const hasMore = items.length < total;

  return (
    <Card style={styles.card} testID="credits-ledger-card">
      <Pressable
        accessibilityLabel="积分消耗明细"
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={toggleExpanded}
        style={({ pressed }) => [styles.header, pressed && { opacity: 0.72 }]}
        testID="credits-ledger-header"
      >
        <View style={styles.headerLeft}>
          <Text style={[styles.title, { color: theme.colors.text }]}>
            积分消耗明细
          </Text>
          <Text style={[styles.sub, { color: theme.colors.textTertiary }]}>
            JarvisHub 云端积分变动记录
          </Text>
        </View>
        <View style={styles.headerRight}>
          <Text
            numberOfLines={1}
            style={[styles.summaryText, { color: theme.colors.textSecondary }]}
          >
            {netDeltaSummary}
          </Text>
          <Text style={[styles.chevron, { color: ACCENT_TEAL }]}>
            {expanded ? '收起 ⌄' : '展开 ›'}
          </Text>
        </View>
      </Pressable>

      {expanded ? (
        <View
          style={[styles.body, { borderTopColor: theme.colors.separator }]}
          testID="credits-ledger-body"
        >
          {!cloud.loggedIn ? (
            <View style={styles.stateBox} testID="credits-ledger-signed-out">
              <Text
                style={[styles.stateText, { color: theme.colors.textSecondary }]}
              >
                登录 JarvisHub 账号后可查看积分消耗明细
              </Text>
              <Pressable
                onPress={() => router.push('/account')}
                style={[styles.actionBtn, { borderColor: ACCENT_TEAL }]}
                testID="credits-ledger-login-btn"
              >
                <Text style={[styles.actionBtnText, { color: ACCENT_TEAL }]}>
                  去登录 ›
                </Text>
              </Pressable>
            </View>
          ) : loading && items.length === 0 ? (
            <View style={styles.stateBox} testID="credits-ledger-loading">
              <ActivityIndicator color={ACCENT_TEAL} size="small" />
              <Text
                style={[styles.stateText, { color: theme.colors.textSecondary }]}
              >
                正在加载积分消耗明细…
              </Text>
            </View>
          ) : errorMsg !== null && items.length === 0 ? (
            <View style={styles.stateBox} testID="credits-ledger-error">
              <Text style={[styles.stateText, { color: theme.colors.danger }]}>
                {errorMsg}
              </Text>
              <Pressable
                onPress={() => void loadPage(0, false)}
                style={[
                  styles.actionBtn,
                  { borderColor: theme.colors.separator },
                ]}
                testID="credits-ledger-retry-btn"
              >
                <Text style={[styles.actionBtnText, { color: theme.colors.text }]}>
                  重试
                </Text>
              </Pressable>
            </View>
          ) : items.length === 0 ? (
            <View style={styles.stateBox} testID="credits-ledger-empty">
              <Text
                style={[styles.stateText, { color: theme.colors.textSecondary }]}
              >
                暂无积分消耗记录
              </Text>
            </View>
          ) : (
            <>
              {items.map((item, idx) => {
                const isCredit = item.delta_credits >= 0;
                const sign = isCredit ? '+' : '';
                const timeText = formatLedgerTime(item.created_at);
                const detailParts = [
                  timeText,
                  item.model_id || item.note,
                ].filter(Boolean);
                return (
                  <View
                    key={item.id}
                    style={[
                      styles.itemRow,
                      idx < items.length - 1 && {
                        borderBottomColor: theme.colors.separator,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                      },
                    ]}
                    testID={`credits-ledger-item-${item.id}`}
                  >
                    <View style={styles.itemLeft}>
                      <Text
                        numberOfLines={1}
                        style={[styles.itemTitle, { color: theme.colors.text }]}
                      >
                        {item.kind_label || item.kind}
                      </Text>
                      {detailParts.length > 0 ? (
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.itemSub,
                            { color: theme.colors.textTertiary },
                          ]}
                        >
                          {detailParts.join(' · ')}
                        </Text>
                      ) : null}
                    </View>
                    <View style={styles.itemRight}>
                      <Text
                        style={[
                          styles.itemDelta,
                          {
                            color: isCredit ? ACCENT_TEAL : theme.colors.text,
                          },
                        ]}
                      >
                        {`${sign}${formatCredits(item.delta_credits)}`}
                      </Text>
                      <Text
                        style={[
                          styles.itemBalance,
                          { color: theme.colors.textTertiary },
                        ]}
                      >
                        {`余 ${formatCredits(item.balance_after)}`}
                      </Text>
                    </View>
                  </View>
                );
              })}

              <View
                style={[
                  styles.footerRow,
                  { borderTopColor: theme.colors.separator },
                ]}
              >
                {hasMore ? (
                  <Pressable
                    disabled={loadingMore}
                    onPress={() => void loadPage(items.length, true)}
                    style={styles.footerBtn}
                    testID="credits-ledger-load-more"
                  >
                    <Text style={[styles.footerBtnText, { color: ACCENT_TEAL }]}>
                      {loadingMore
                        ? '加载中…'
                        : `加载更多（${items.length}/${total}）`}
                    </Text>
                  </Pressable>
                ) : (
                  <Text
                    style={[
                      styles.footerHint,
                      { color: theme.colors.textTertiary },
                    ]}
                  >
                    {`共 ${items.length} 笔记录`}
                  </Text>
                )}
                <Pressable
                  onPress={toggleExpanded}
                  style={styles.footerBtn}
                  testID="credits-ledger-collapse-btn"
                >
                  <Text
                    style={[
                      styles.footerBtnText,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    收起
                  </Text>
                </Pressable>
              </View>
            </>
          )}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 0,
    overflow: 'hidden',
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 58,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  headerLeft: {
    flex: 1,
    marginRight: spacing.sm,
    minWidth: 0,
  },
  title: {
    ...typography.subheadline,
    fontWeight: '700',
  },
  sub: {
    ...typography.caption,
    marginTop: 2,
  },
  headerRight: {
    alignItems: 'flex-end',
    flexShrink: 0,
    gap: 2,
  },
  summaryText: {
    ...typography.caption,
    fontWeight: '500',
  },
  chevron: {
    ...typography.caption,
    fontWeight: '600',
  },
  body: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  stateBox: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.lg,
  },
  stateText: {
    ...typography.footnote,
    textAlign: 'center',
  },
  actionBtn: {
    borderRadius: radii.small,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  actionBtnText: {
    ...typography.footnote,
    fontWeight: '600',
  },
  itemRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  itemLeft: {
    flex: 1,
    marginRight: spacing.md,
    minWidth: 0,
  },
  itemTitle: {
    ...typography.footnote,
    fontWeight: '600',
  },
  itemSub: {
    ...typography.caption,
    marginTop: 2,
  },
  itemRight: {
    alignItems: 'flex-end',
    flexShrink: 0,
  },
  itemDelta: {
    ...typography.footnote,
    fontWeight: '700',
  },
  itemBalance: {
    ...typography.caption,
    marginTop: 2,
  },
  footerRow: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  footerBtn: {
    paddingVertical: 4,
  },
  footerBtnText: {
    ...typography.footnote,
    fontWeight: '600',
  },
  footerHint: {
    ...typography.caption,
  },
});
