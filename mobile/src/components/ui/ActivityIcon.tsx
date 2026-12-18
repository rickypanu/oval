import Svg, { Circle, Path } from 'react-native-svg';

import type { ActivityKind } from '../../lib/types';

/** Ovalo's own run / walk / cycle pictures (drawn with strokes, so they take any colour and size). */
export default function ActivityIcon({ kind, size = 24, color = '#13233F' }: { kind: ActivityKind; size?: number; color?: string }) {
  const stroke = { stroke: color, strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {kind === 'run' && (
        <>
          <Circle cx="15.5" cy="4.6" r="1.9" fill={color} />
          <Path d="M13.2 8.6 L10.6 13.2" {...stroke} />
          <Path d="M13 9.4 L16.6 11 L19 9.6" {...stroke} />
          <Path d="M12.7 9.6 L9.2 10.4 L7.4 13" {...stroke} />
          <Path d="M10.6 13.2 L14.2 15.4 L13.2 20" {...stroke} />
          <Path d="M10.6 13.2 L7.6 16.6 L4.2 16.6" {...stroke} />
        </>
      )}
      {kind === 'walk' && (
        <>
          <Circle cx="12.5" cy="4.6" r="1.9" fill={color} />
          <Path d="M12.5 8.2 L12.2 14" {...stroke} />
          <Path d="M12.4 9.4 L9.8 13.4" {...stroke} />
          <Path d="M12.4 9.4 L15 13" {...stroke} />
          <Path d="M12.2 14 L9.8 20.2" {...stroke} />
          <Path d="M12.2 14 L15 20.2" {...stroke} />
        </>
      )}
      {kind === 'cycle' && (
        <>
          <Circle cx="5.6" cy="16.6" r="3.4" {...stroke} />
          <Circle cx="18.4" cy="16.6" r="3.4" {...stroke} />
          <Path d="M5.6 16.6 L9.6 11 L15 11 L18.4 16.6 M9.6 11 L12 16.6 L15 11" {...stroke} />
          <Path d="M15 11 L14 8 L16.6 8" {...stroke} />
          <Circle cx="9.4" cy="5" r="1.7" fill={color} />
          <Path d="M9.8 7 L11 10.2 L13.4 9 L14.4 8.4" {...stroke} />
        </>
      )}
    </Svg>
  );
}
