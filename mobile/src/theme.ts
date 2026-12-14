/**
 * Ovalo's look: one place for colours, corners, shadows and text sizes, so every screen feels the same.
 * Brand: deep navy (#13233F) with the track orange (#FF5B2E).
 */
import { Platform, type ViewStyle } from 'react-native';

export const colors = {
  navy: '#13233F',
  navy2: '#1C3157',
  ink: '#16213A',
  text: '#26324B',
  muted: '#6B7690',
  faint: '#9AA4B8',
  line: '#E6EAF2',
  soft: '#F1F4F9',
  bg: '#F6F8FC',
  card: '#FFFFFF',
  orange: '#FF5B2E',
  orangeSoft: '#FFF0EA',
  green: '#16A34A',
  greenSoft: '#E9F8EF',
  red: '#E5484D',
  redSoft: '#FDECEC',
  amber: '#D97706',
  amberSoft: '#FFF6E5',
  blue: '#2F6FED',
  white: '#FFFFFF',
};

export const radius = { sm: 10, md: 14, lg: 18, xl: 24, pill: 999 };
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 };

/** Soft, layered shadows (Android uses elevation). */
export const shadow: Record<'sm' | 'md' | 'lg', ViewStyle> = {
  sm: Platform.select<ViewStyle>({
    android: { elevation: 2 },
    default: { shadowColor: '#0B1730', shadowOpacity: 0.06, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } },
  })!,
  md: Platform.select<ViewStyle>({
    android: { elevation: 5 },
    default: { shadowColor: '#0B1730', shadowOpacity: 0.1, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } },
  })!,
  lg: Platform.select<ViewStyle>({
    android: { elevation: 10 },
    default: { shadowColor: '#0B1730', shadowOpacity: 0.16, shadowRadius: 24, shadowOffset: { width: 0, height: 10 } },
  })!,
};

export const type = {
  display: { fontSize: 28, fontWeight: '800' as const, color: colors.ink, letterSpacing: -0.5 },
  h1: { fontSize: 22, fontWeight: '800' as const, color: colors.ink, letterSpacing: -0.3 },
  h2: { fontSize: 17, fontWeight: '700' as const, color: colors.ink },
  body: { fontSize: 15, color: colors.text, lineHeight: 21 },
  small: { fontSize: 13, color: colors.muted },
  tiny: { fontSize: 11, color: colors.muted, fontWeight: '700' as const, letterSpacing: 0.6, textTransform: 'uppercase' as const },
};
