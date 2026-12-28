import { Platform } from 'react-native';

/**
 * 返回当前平台对应的安全存储名称（避免在 Android 上硬编码 iOS Keychain）。
 */
export function getSecureStorageName(os: string = Platform.OS): string {
  if (os === 'ios') {
    return 'iOS Keychain';
  }
  if (os === 'android') {
    return 'Android Keystore';
  }
  return '系统安全存储';
}

export function getSecureStorageFullLabel(os: string = Platform.OS): string {
  return `${getSecureStorageName(os)}（SecureStore）`;
}
