import * as THREE from 'three';
import React, { useEffect, useMemo } from 'react';
import { useTexture } from '@react-three/drei';
import { ShirtPart, buildShirtPartGeometry, isShirtTemplateSize } from '../src/utils/shirtTemplate';

type ImageSize = { width?: number; height?: number } | undefined;

const sizeOf = (texture: THREE.Texture): { w: number; h: number } => {
  const img = texture.image as (ImageSize & { naturalWidth?: number; naturalHeight?: number });
  return { w: img?.naturalWidth || img?.width || 0, h: img?.naturalHeight || img?.height || 0 };
};

/** True quando a textura carregada segue o template de camisa (proporção 7:2). */
export function isShirtTemplateTexture(texture: THREE.Texture | null | undefined): boolean {
  if (!texture) return false;
  const { w, h } = sizeOf(texture);
  return isShirtTemplateSize(w, h);
}

/** Carrega a textura do item "shirt" equipado e diz se ela é uma camisa (template) ou uma T-shirt. */
export function useShirtTexture(url: string) {
  const texture = useTexture(url) as THREE.Texture;
  return { texture, isTemplate: isShirtTemplateTexture(texture) };
}

/**
 * Camada de camisa de UMA parte do corpo. Deve ser filho do mesh base da parte
 * (torso ou braço), então herda posição, rotação e animação dele.
 * A caixa tem o mesmo tamanho da parte e cada face usa o recorte certo do template;
 * pixels transparentes deixam a cor do corpo aparecer por baixo.
 */
export function ShirtTemplateOverlay({ texture: source, part }: { texture: THREE.Texture; part: ShirtPart }) {
  const { w, h } = sizeOf(source);

  const texture = useMemo(() => {
    const t = source.clone();
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    // sem mipmaps: um atlas com mipmaps mistura faces vizinhas à distância
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }, [source]);

  const geometry = useMemo(() => buildShirtPartGeometry(part, w, h), [part, w, h]);

  useEffect(() => () => { texture.dispose(); }, [texture]);
  useEffect(() => () => { geometry.dispose(); }, [geometry]);

  return (
    <mesh geometry={geometry} scale={1.006} renderOrder={1}>
      <meshStandardMaterial
        map={texture}
        transparent
        depthWrite={false}
        roughness={0.3}
        polygonOffset
        polygonOffsetFactor={-2}
        polygonOffsetUnits={-2}
      />
    </mesh>
  );
}

/**
 * Camada explícita de camisa completa (shirtv2) para torso, leftArm ou rightArm.
 * Sempre renderiza usando o template 14x4 do Brickla.
 */
export function ShirtV2Overlay({ url, part }: { url: string; part: ShirtPart }) {
  const texture = useTexture(url) as THREE.Texture;
  return <ShirtTemplateOverlay texture={texture} part={part} />;
}

/**
 * Atalho: carrega a textura e, se for uma camisa (template), desenha a camada da parte.
 * Se for uma T-shirt antiga (imagem quadrada) mostra `tshirt` (o decal antigo, só no torso) ou nada.
 */
export function ShirtLayer({
  url,
  part,
  tshirt,
  skipIfTemplate = false,
}: {
  url: string;
  part: ShirtPart;
  tshirt?: React.ReactNode;
  skipIfTemplate?: boolean;
}) {
  const { texture, isTemplate } = useShirtTexture(url);
  if (isTemplate) return skipIfTemplate ? null : <ShirtTemplateOverlay texture={texture} part={part} />;
  return <>{tshirt ?? null}</>;
}
