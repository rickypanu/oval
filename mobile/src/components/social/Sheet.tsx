import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

export type SheetOption = { label: string; onPress: () => void; danger?: boolean };

/** Bottom action sheet (Android alerts only allow 3 buttons). */
export default function Sheet({ visible, title, options, onClose }: {
  visible: boolean; title?: string; options: SheetOption[]; onClose: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          {!!title && <Text style={styles.title}>{title}</Text>}
          {options.map((o) => (
            <Pressable key={o.label} style={styles.row} onPress={() => { onClose(); setTimeout(o.onPress, 50); }}>
              <Text style={[styles.label, o.danger && styles.danger]}>{o.label}</Text>
            </Pressable>
          ))}
          <Pressable style={[styles.row, styles.cancel]} onPress={onClose}><Text style={styles.label}>Cancel</Text></Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingBottom: 24, paddingTop: 8 },
  title: { textAlign: 'center', color: '#718096', fontWeight: '600', paddingVertical: 10 },
  row: { paddingVertical: 15, paddingHorizontal: 22, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#e2e8f0' },
  label: { fontSize: 16, color: '#1a202c', textAlign: 'center' },
  danger: { color: '#e53e3e', fontWeight: '700' },
  cancel: { marginTop: 6 },
});
