import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ui } from './ui';

export default function Chips({ items, value, onChange }: { items: { key: string; label: string }[]; value: string; onChange: (k: string) => void }) {
  return (
    <View style={styles.chips}>
      {items.map((i) => (
        <Pressable key={i.key} onPress={() => onChange(i.key)} style={[ui.chip, value === i.key && ui.chipOn]}>
          <Text style={[ui.chipText, value === i.key && ui.chipTextOn]}>{i.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
});
