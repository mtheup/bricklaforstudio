import * as THREE from 'three';

/**
 * Template de camisa do Brickla (formato próprio, não é o do Roblox).
 *
 * A imagem inteira mede 14 x 4 "studs" (proporção 7:2) e contém três blocos lado a lado,
 * cada um é a "caixa aberta" (cruz) de uma parte do corpo:
 *
 *   studs 0..6   -> torso        (2 x 2 x 1)
 *   studs 6..10  -> braço esq.   (1 x 2 x 1)   esq. = lado -X, o mesmo do Character
 *   studs 10..14 -> braço dir.   (1 x 2 x 1)
 *
 * Como as medidas são em studs e não em pixels, a imagem pode ter qualquer resolução
 * desde que mantenha a proporção 7:2 (ex.: 448x128, 896x256, 1792x512).
 *
 * Dentro de cada bloco as faces ficam assim (W = largura, H = altura, D = profundidade):
 *
 *            [ topo  ]
 *   [lado -X][ frente ][lado +X][ costas ]
 *            [ base  ]
 */

export const SHIRT_TEMPLATE_STUDS = { w: 14, h: 4 } as const;

export type ShirtPart = 'torso' | 'leftArm' | 'rightArm';
export type ShirtFace = 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';

/** [x, y, largura, altura] em studs, medidos a partir do canto superior esquerdo da imagem. */
export type ShirtRect = [number, number, number, number];

/** Ordem em que o THREE.BoxGeometry cria as faces (4 vértices por face). */
export const BOX_FACE_ORDER: ShirtFace[] = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];

/** Tamanho (largura, altura, profundidade) da caixa de cada parte, em studs. */
export const SHIRT_PART_SIZE: Record<ShirtPart, [number, number, number]> = {
  torso: [2, 2, 1],
  leftArm: [1, 2, 1],
  rightArm: [1, 2, 1],
};

const crossLayout = (ox: number, W: number, H: number, D: number): Record<ShirtFace, ShirtRect> => ({
  py: [ox + D, 0, W, D], // topo
  nx: [ox, D, D, H], // lado -X
  pz: [ox + D, D, W, H], // frente (+Z)
  px: [ox + D + W, D, D, H], // lado +X
  nz: [ox + D + W + D, D, W, H], // costas (-Z)
  ny: [ox + D, D + H, W, D], // base
});

export const SHIRT_TEMPLATE: Record<ShirtPart, Record<ShirtFace, ShirtRect>> = {
  torso: crossLayout(0, 2, 2, 1),
  leftArm: crossLayout(6, 1, 2, 1),
  rightArm: crossLayout(10, 1, 2, 1),
};

/** True quando a imagem tem a proporção 7:2 do template (as T-shirts antigas são quadradas). */
export function isShirtTemplateSize(width: number, height: number): boolean {
  if (!width || !height) return false;
  const target = SHIRT_TEMPLATE_STUDS.w / SHIRT_TEMPLATE_STUDS.h;
  return Math.abs(width / height - target) < 0.06;
}

/**
 * Gera um PNG data URL do template oficial de camisa Brickla (14x4 studs = 896x256 px)
 * para o usuário baixar e desenhar sua camisa completa (shirtv2).
 */
export function generateShirtTemplateDataUrl(pxPerStud = 64): string {
  const W = SHIRT_TEMPLATE_STUDS.w * pxPerStud; // 896
  const H = SHIRT_TEMPLATE_STUDS.h * pxPerStud; // 256
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Transparent background
  ctx.clearRect(0, 0, W, H);

  const partColors: Record<ShirtPart, { fill: string; stroke: string; label: string }> = {
    torso: { fill: 'rgba(59, 130, 246, 0.20)', stroke: '#2563eb', label: 'TORSO' },
    leftArm: { fill: 'rgba(16, 185, 129, 0.20)', stroke: '#059669', label: 'L.ARM' },
    rightArm: { fill: 'rgba(245, 158, 11, 0.20)', stroke: '#d97706', label: 'R.ARM' },
  };

  const faceLabels: Record<ShirtFace, string> = {
    py: 'TOP',
    ny: 'BOT',
    nx: 'L',
    px: 'R',
    pz: 'FRONT',
    nz: 'BACK',
  };

  (['torso', 'leftArm', 'rightArm'] as ShirtPart[]).forEach((part) => {
    const rects = SHIRT_TEMPLATE[part];
    const style = partColors[part];
    (Object.keys(rects) as ShirtFace[]).forEach((face) => {
      const [sx, sy, sw, sh] = rects[face];
      const x = sx * pxPerStud;
      const y = sy * pxPerStud;
      const w = sw * pxPerStud;
      const h = sh * pxPerStud;

      ctx.fillStyle = style.fill;
      ctx.fillRect(x, y, w, h);

      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);

      ctx.fillStyle = '#1e293b';
      ctx.font = `bold ${Math.max(10, Math.floor(pxPerStud * 0.22))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(faceLabels[face], x + w / 2, y + h / 2 - 7);
      ctx.font = `${Math.max(8, Math.floor(pxPerStud * 0.16))}px sans-serif`;
      ctx.fillText(style.label, x + w / 2, y + h / 2 + 8);
    });
  });

  return canvas.toDataURL('image/png');
}

/**
 * Cria a caixa de uma parte do corpo com os UVs de cada face apontando para o retângulo
 * certo do template. `texW`/`texH` são o tamanho real da imagem: cada face é encolhida
 * meio pixel para que o filtro bilinear não puxe cor da face vizinha dentro da imagem.
 */
export function buildShirtPartGeometry(part: ShirtPart, texW: number, texH: number): THREE.BoxGeometry {
  const [bw, bh, bd] = SHIRT_PART_SIZE[part];
  const geo = new THREE.BoxGeometry(bw, bh, bd);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const rects = SHIRT_TEMPLATE[part];
  const padU = texW > 0 ? 0.5 / texW : 0;
  const padV = texH > 0 ? 0.5 / texH : 0;
  const { w: TW, h: TH } = SHIRT_TEMPLATE_STUDS;

  BOX_FACE_ORDER.forEach((face, i) => {
    const [x, y, w, h] = rects[face];
    const u0 = x / TW + padU;
    const u1 = (x + w) / TW - padU;
    const v0 = 1 - (y + h) / TH + padV; // borda de baixo do retângulo (v cresce para cima)
    const v1 = 1 - y / TH - padV; // borda de cima
    for (let k = 0; k < 4; k++) {
      const idx = i * 4 + k;
      uv.setXY(idx, u0 + uv.getX(idx) * (u1 - u0), v0 + uv.getY(idx) * (v1 - v0));
    }
  });

  uv.needsUpdate = true;
  return geo;
}
