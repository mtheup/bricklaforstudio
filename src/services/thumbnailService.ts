import { Asset, buildHatMannequinAvatar, buildShirtV2MannequinAvatar } from '../types';
import { renderAvatarSnapshotDataUrl } from '../components/Avatar3D';
import { uploadToCloudinary } from './cloudinary';

function dataUrlToFile(dataUrl: string, filename: string): File {
  const arr = dataUrl.split(',');
  const mimeMatch = arr[0].match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const bstr = atob(arr[1]);
  let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while (n--) {
    u8arr[n] = bstr.charCodeAt(n);
  }
  return new File([u8arr], filename, { type: mime });
}

export async function generateAndUploadAssetThumbnail(
  type: 'hat' | 'shirtv2',
  data: Pick<
    Asset,
    'name' | 'imageUrl' | 'modelUrl' | 'modelData' | 'modelScale' | 'modelOffset' | 'modelRotation'
  >
): Promise<string> {
  if (type === 'shirtv2' && !data.imageUrl) {
    throw new Error('Camisa sem imagem para renderizar capa.');
  }
  if (type === 'hat' && !data.modelUrl && (!data.modelData || data.modelData.length === 0)) {
    if (data.imageUrl) return data.imageUrl;
    throw new Error('Chapéu sem modelo 3D para renderizar capa.');
  }

  const avatar =
    type === 'shirtv2'
      ? buildShirtV2MannequinAvatar(data.imageUrl)
      : buildHatMannequinAvatar(data);

  const dataUrl = await renderAvatarSnapshotDataUrl(avatar, false);
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    throw new Error('Falha ao capturar imagem 3D da capa.');
  }

  const safeName = (data.name || type).replace(/[^a-z0-9_-]/gi, '_').slice(0, 32) || type;
  const file = dataUrlToFile(dataUrl, `${safeName}_cover.png`);
  return await uploadToCloudinary(file, 'image', true);
}
