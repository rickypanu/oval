import { router } from 'expo-router';
import { Text, type TextStyle } from 'react-native';

/** Text with @usernames highlighted; tapping one opens a people search for it. */
export default function MentionText({ text, style, numberOfLines }: { text: string; style?: TextStyle; numberOfLines?: number }) {
  const parts = text.split(/(@[a-z0-9._]{3,30})/gi);
  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {parts.map((p, i) =>
        p.startsWith('@') && p.length > 3 ? (
          <Text key={i} style={{ color: '#2b6cb0', fontWeight: '700' }} onPress={() => router.push({ pathname: '/people', params: { q: p.slice(1) } })}>
            {p}
          </Text>
        ) : (
          <Text key={i}>{p}</Text>
        ),
      )}
    </Text>
  );
}
