import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';

export type IconName = ComponentProps<typeof Ionicons>['name'];

/** One icon family everywhere (Ionicons: clean, rounded, consistent stroke). */
export default function Icon({ name, size = 22, color = '#16213A', style }: { name: IconName; size?: number; color?: ColorValue; style?: ComponentProps<typeof Ionicons>['style'] }) {
  return <Ionicons name={name} size={size} color={color as string} style={style} />;
}
