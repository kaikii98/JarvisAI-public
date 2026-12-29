import { radii } from '@/constants/theme';
import { useColorTheme } from '@/hooks/useColorTheme';
import type { ModelParameterStatus } from '@/services/providers/modelDefaultsResolver';

export interface StatusToneColors {
  bg: string;
  border: string;
  text: string;
  dot: string;
}

export interface ProviderVisualTheme {
  isDark: boolean;
  canvasBg: string;
  cardBg: string;
  cardBorder: string;
  cardRadius: number;
  pillRadius: number;
  primaryBg: string;
  primaryText: string;
  secondaryBg: string;
  secondaryBorder: string;
  secondaryText: string;
  accent: string;
  accentSoft: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  statusTones: Record<ModelParameterStatus, StatusToneColors>;
}

export function useProviderVisualTheme(): ProviderVisualTheme {
  const theme = useColorTheme();
  const isDark = theme.colorScheme === 'dark';

  return {
    isDark,
    canvasBg: isDark ? '#0B0B0D' : '#F5F5F7',
    cardBg: isDark ? '#161618' : '#FFFFFF',
    cardBorder: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(0, 0, 0, 0.08)',
    cardRadius: radii.card, // 18px
    pillRadius: 999,
    primaryBg: isDark ? '#F5F5F5' : '#111111',
    primaryText: isDark ? '#111111' : '#FFFFFF',
    secondaryBg: isDark ? '#242426' : '#F2F2F2',
    secondaryBorder: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)',
    secondaryText: isDark ? '#F5F5F5' : '#111111',
    accent: isDark ? '#F5F5F5' : '#111111',
    accentSoft: isDark ? '#242426' : '#F2F2F2',
    textPrimary: isDark ? '#F5F5F5' : '#111111',
    textSecondary: isDark ? '#A1A1A6' : '#666666',
    textTertiary: '#8E8E93',
    statusTones: isDark
      ? {
          preset: {
            bg: '#202024',
            border: 'rgba(255, 255, 255, 0.12)',
            text: '#E5E5EA',
            dot: '#4ADE80',
          },
          fallback: {
            bg: '#202024',
            border: 'rgba(255, 255, 255, 0.12)',
            text: '#A1A1A6',
            dot: '#8E8E93',
          },
          custom: {
            bg: '#26262A',
            border: 'rgba(255, 255, 255, 0.20)',
            text: '#FFFFFF',
            dot: '#F5F5F5',
          },
        }
      : {
          preset: {
            bg: '#F5F5F7',
            border: 'rgba(0, 0, 0, 0.10)',
            text: '#333333',
            dot: '#2E7D32',
          },
          fallback: {
            bg: '#F5F5F7',
            border: 'rgba(0, 0, 0, 0.10)',
            text: '#666666',
            dot: '#8E8E93',
          },
          custom: {
            bg: '#F2F2F2',
            border: 'rgba(0, 0, 0, 0.16)',
            text: '#111111',
            dot: '#111111',
          },
        },
  };
}
