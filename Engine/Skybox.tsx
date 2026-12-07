import React, { useState, useEffect, useMemo } from 'react';
import { useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { activeSession } from '../src/api/GameApiBridge';

export const SKYBOX_TEXTURE_URL = '/coisas/null_plainsky.png';
export const FALLBACK_SKYBOX_TEXTURE_URL = '/coisas/null_plainsky.png';

type SkyFaces = { bk?: string; dn?: string; ft?: string; lf?: string; rt?: string; up?: string };
const FACE_ORDER: (keyof SkyFaces)[] = ['rt', 'lf', 'up', 'dn', 'bk', 'ft']; // BoxGeometry: +x -x +y -y +z -z

class SkyboxErrorBoundary extends React.Component<
  { fallbackTint: string; resetKey: string; children: React.ReactNode },
  { hasError: boolean; prevKey: string }
> {
  state = { hasError: false, prevKey: '' };

  static getDerivedStateFromProps(
    props: { resetKey: string },
    state: { hasError: boolean; prevKey: string }
  ) {
    if (props.resetKey !== state.prevKey) {
      return { hasError: false, prevKey: props.resetKey };
    }
    return null;
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: any) {
    console.warn('Skybox texture failed to load, using fallback sky color.', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <mesh renderOrder={-100}>
          <sphereGeometry args={[500, 32, 20]} />
          <meshBasicMaterial color={this.props.fallbackTint} side={THREE.BackSide} depthWrite={false} />
        </mesh>
      );
    }
    return this.props.children;
  }
}

/** Custom skybox set from Lua (Sky:setSkybox / Sky.skyboxBk ...). Missing faces stay as flat colour. */
function CubeSky({ faces, tint }: { faces: SkyFaces; tint: string }) {
  const urls = FACE_ORDER.map(f => faces[f] || SKYBOX_TEXTURE_URL);
  const textures = useTexture(urls);

  useEffect(() => {
    textures.forEach((t: THREE.Texture) => {
      if (t.colorSpace !== THREE.SRGBColorSpace) {
        t.colorSpace = THREE.SRGBColorSpace;
        t.needsUpdate = true;
      }
    });
  }, [textures]);

  return (
    <mesh renderOrder={-100} scale={[-1, 1, 1]}>
      <boxGeometry args={[900, 900, 900]} />
      {textures.map((t: THREE.Texture, i: number) => (
        <meshBasicMaterial key={i} attach={`material-${i}`} map={t} color={tint} side={THREE.BackSide} depthWrite={false} />
      ))}
    </mesh>
  );
}

function DefaultSkySphere({ tint }: { tint: string }) {
  const texture = useTexture(SKYBOX_TEXTURE_URL);

  useEffect(() => {
    if (texture) {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.needsUpdate = true;
    }
  }, [texture]);

  return (
    <mesh renderOrder={-100}>
      <sphereGeometry args={[500, 60, 40]} />
      <meshBasicMaterial map={texture} color={tint} side={THREE.BackSide} depthWrite={false} />
    </mesh>
  );
}

export function Skybox() {
  const [lighting, setLighting] = useState(() => ({ ...activeSession.lighting }));
  const [skyFaces, setSkyFaces] = useState<SkyFaces>(() => ({ ...(activeSession.sky || {}) }));

  useEffect(() => {
    const update = () => {
      setLighting({ ...activeSession.lighting });
      const { onChangeCallbacks: _cb, ...faces } = (activeSession.sky || {}) as any;
      setSkyFaces(faces);
    };
    if (!activeSession.lighting.onChangeCallbacks) {
      activeSession.lighting.onChangeCallbacks = [];
    }
    activeSession.lighting.onChangeCallbacks.push(update);
    return () => {
      const idx = activeSession.lighting.onChangeCallbacks?.indexOf(update);
      if (idx !== undefined && idx !== -1) {
        activeSession.lighting.onChangeCallbacks?.splice(idx, 1);
      }
    };
  }, []);

  const skyTint = useMemo(() => {
    const t = ((lighting.time ?? 14) % 24 + 24) % 24;
    const angle = ((t - 6) / 24) * Math.PI * 2;
    const sunElev = Math.sin(angle); // -1 at midnight, 0 at 6:00/18:00, +1 at noon

    const dayFactor = THREE.MathUtils.clamp((sunElev + 0.25) / 0.65, 0, 1);
    const sunsetFactor = Math.max(0, 1 - Math.abs(sunElev) * 3.5);

    const nightCol = new THREE.Color('#0b1026');
    const sunsetCol = new THREE.Color('#ff9e66');
    const customSkyHex = (lighting.skyColor || '#87ceeb').toLowerCase();
    const dayCol = customSkyHex === '#87ceeb' ? new THREE.Color('#ffffff') : new THREE.Color(lighting.skyColor);

    const col = nightCol.clone().lerp(dayCol, dayFactor);
    if (sunsetFactor > 0.01 && customSkyHex === '#87ceeb') {
      col.lerp(sunsetCol, sunsetFactor * 0.45);
    }

    const bScale = THREE.MathUtils.clamp(lighting.brightness ?? 1.0, 0.05, 1.5);
    col.multiplyScalar(Math.min(1, bScale));
    return `#${col.getHexString()}`;
  }, [lighting.time, lighting.brightness, lighting.skyColor]);

  const hasCustomFaces = Object.values(skyFaces).some(Boolean);
  const resetKey = hasCustomFaces ? JSON.stringify(skyFaces) : SKYBOX_TEXTURE_URL;

  return (
    <SkyboxErrorBoundary fallbackTint={skyTint} resetKey={resetKey}>
      {hasCustomFaces ? (
        <CubeSky faces={skyFaces} tint={skyTint} />
      ) : (
        <DefaultSkySphere tint={skyTint} />
      )}
    </SkyboxErrorBoundary>
  );
}

