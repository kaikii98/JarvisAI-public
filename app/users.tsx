import { Alert, Linking, StyleSheet, View } from 'react-native';
import { Button, EmptyState, GroupedSection, Row, Screen } from '@/components/ui';
import { spacing } from '@/constants/theme';
import {
  canUserAccessAdmin,
  DEFAULT_JARVISHUB_URL,
  formatAdminRoleLabel,
} from '@/services/auth/authClient';
import { useAuthStore } from '@/stores/authStore';

export const JARVISHUB_ADMIN_URL = `${DEFAULT_JARVISHUB_URL}/admin`;

/**
 * 权限与管理概览（对齐 JarvisHub can_access_admin 与 admin_role）。
 * 非管理员隐藏/拦截；管理员展示只读概览与一键打开后台入口。
 */
export default function UsersScreen() {
  const user = useAuthStore((state) => state.user);
  const isAdmin = canUserAccessAdmin(user);

  if (!isAdmin || user === null) {
    return (
      <Screen title="权限管理">
        <EmptyState
          description="仅 super_admin 或 ops_admin 管理员可访问此页面。"
          icon="lock.fill"
          title="无访问权限"
        />
      </Screen>
    );
  }

  const handleOpenAdmin = async () => {
    try {
      const supported = await Linking.canOpenURL(JARVISHUB_ADMIN_URL);
      if (!supported) {
        Alert.alert('无法打开浏览器', `请手动访问 ${JARVISHUB_ADMIN_URL}`);
        return;
      }
      await Linking.openURL(JARVISHUB_ADMIN_URL);
    } catch {
      Alert.alert('打开失败', `请手动访问 ${JARVISHUB_ADMIN_URL}`);
    }
  };

  return (
    <Screen subtitle="JarvisHub 管理控制台入口（只读概览）" title="权限管理">
      <GroupedSection title="管理员身份">
        <Row title="当前账号" value={user.name} />
        {user.email ? <Row title="绑定邮箱" value={user.email} /> : null}
        <Row
          title="管理角色"
          value={formatAdminRoleLabel(user.adminRole, user.role)}
        />
        <Row title="管理后台地址" value={JARVISHUB_ADMIN_URL} />
      </GroupedSection>

      <View style={styles.actions}>
        <Button
          onPress={() => void handleOpenAdmin()}
          testID="open-jarvishub-admin-btn"
          title="打开 JarvisHub 管理后台"
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: {
    paddingHorizontal: spacing.page,
    paddingTop: spacing.md,
  },
});
