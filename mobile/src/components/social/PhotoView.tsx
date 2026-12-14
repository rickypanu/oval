import { Image, type ImageStyle, type StyleProp } from 'react-native';

import { apiUrl } from '../../lib/config';
import { useAuth } from '../../lib/store';

/** A post photo (photos need your login token, like everything else on the server). */
export default function PhotoView({ id, style }: { id: string; style?: StyleProp<ImageStyle> }) {
  const token = useAuth((s) => s.token);
  return (
    <Image
      source={{ uri: `${apiUrl()}/photos/${id}`, headers: token ? { Authorization: `Bearer ${token}` } : undefined }}
      style={style}
      resizeMode="cover"
    />
  );
}
