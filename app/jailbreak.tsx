import { View } from 'react-native';
import { Banner, Screen } from '@/components/ui';
import { JailbreakSettingsSection } from '@/features/settings/JailbreakSettingsSection';

/**
 * 破甲设置页（JB-01）。
 *
 * 入口挂在设置页「隐私与数据」分组：破甲改的是发给模型的系统提示词，
 * 属于「数据离开本机时会带些什么」这一类，放在隐私分组比放在模型分组更好解释。
 */
export default function JailbreakScreen() {
  return (
    <Screen subtitle="该功能待上线，当前仅作只读展示。" title="破甲模式">
      <Banner message="破甲模式待上线，当前暂不支持切换或修改配置。" variant="info" />
      <View pointerEvents="none" style={{ opacity: 0.45 }}>
        <JailbreakSettingsSection />
      </View>
    </Screen>
  );
}
