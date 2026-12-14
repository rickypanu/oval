import { SaveFormat, manipulateAsync } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { api } from './api';

/** Pick photos from the gallery, shrink each to 1080 px wide JPEG (~150-400 KB) and upload. Returns the photo ids. */
export async function pickAndUploadPhotos(max: number, onProgress?: (done: number, total: number) => void): Promise<string[]> {
  if (max <= 0) return [];
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: max > 1,
    selectionLimit: max,
    quality: 1,
  });
  if (res.canceled) return [];
  const assets = res.assets.slice(0, max);
  const ids: string[] = [];
  for (let i = 0; i < assets.length; i++) {
    onProgress?.(i, assets.length);
    const a = assets[i];
    const actions = a.width > 1080 ? [{ resize: { width: 1080 } }] : [];
    const small = await manipulateAsync(a.uri, actions, { compress: 0.72, format: SaveFormat.JPEG, base64: true });
    if (!small.base64) continue;
    const { id } = await api.uploadPhoto(small.base64);
    ids.push(id);
  }
  onProgress?.(assets.length, assets.length);
  return ids;
}
