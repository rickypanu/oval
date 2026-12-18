import { useState } from 'react';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';

import { colors, radius, shadow } from '../../theme';
import Icon from '../ui/Icon';
import IconButton from '../ui/IconButton';
import type { MapHandle } from './types';

/** Google-Maps-style buttons on the right: places, compass, my location, whole ground, zoom in/out. */
export default function MapControls({ map, compassDeg, onPlaces, onLocate, located, style }: {
  map: React.RefObject<MapHandle | null>;
  /** where north points on screen (degrees clockwise from up) */
  compassDeg: number;
  onPlaces: () => void;
  onLocate: () => void;
  located: boolean;
  style?: ViewStyle;
}) {
  const [sat, setSat] = useState(false);
  return (
    <View style={[styles.col, style]} pointerEvents="box-none">
      <IconButton icon="search" label="Places" onPress={onPlaces} size={42} testID="places" />
      <IconButton icon={sat ? 'map-outline' : 'earth-outline'} label={sat ? 'Street map' : 'Satellite view'} testID="basemap" size={42}
        onPress={() => { const next = !sat; setSat(next); map.current?.basemap?.(next ? 'satellite' : 'map'); }} />
      <IconButton icon="navigate-outline" label="Point north" onPress={() => map.current?.north()} size={42} testID="compass"
        style={{ transform: [{ rotate: `${compassDeg - 45}deg` }] }} />
      <IconButton icon={located ? 'locate' : 'locate-outline'} label="My location" onPress={onLocate} size={42} testID="locate" />
      <IconButton icon="scan-outline" label="Show the whole ground" onPress={() => map.current?.fit()} size={42} testID="fit-ground" />
      <View style={[styles.zoom, shadow.md]}>
        <Pressable style={styles.zoomBtn} onPress={() => map.current?.zoomBy(1.6)} accessibilityLabel="Zoom in" accessibilityRole="button" testID="zoom-in">
          <Icon name="add" size={22} color={colors.ink} />
        </Pressable>
        <View style={styles.zoomSep} />
        <Pressable style={styles.zoomBtn} onPress={() => map.current?.zoomBy(1 / 1.6)} accessibilityLabel="Zoom out" accessibilityRole="button" testID="zoom-out">
          <Icon name="remove" size={22} color={colors.ink} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  col: { position: 'absolute', right: 14, gap: 10, alignItems: 'center' },
  zoom: { width: 42, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.96)', overflow: 'hidden' },
  zoomBtn: { height: 42, alignItems: 'center', justifyContent: 'center' },
  zoomSep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginHorizontal: 8 },
});
