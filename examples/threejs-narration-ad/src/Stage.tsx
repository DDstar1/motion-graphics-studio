import React, {useLayoutEffect, useMemo} from 'react';
import {interpolate, spring} from 'remotion';
import {useThree} from '@react-three/fiber';
import * as THREE from 'three';
import {Beats, C} from './theme';

const clamp = {extrapolateLeft: 'clamp' as const, extrapolateRight: 'clamp' as const};

const roundedBox = (w: number, h: number, d: number, r: number) => {
  const b = Math.min(r, d / 2 - 0.002);
  const iw = w - 2 * b;
  const ih = h - 2 * b;
  const rr = Math.min(r, iw / 2, ih / 2);
  const x = -iw / 2;
  const y = -ih / 2;
  const s = new THREE.Shape();
  s.moveTo(x + rr, y);
  s.lineTo(x + iw - rr, y);
  s.quadraticCurveTo(x + iw, y, x + iw, y + rr);
  s.lineTo(x + iw, y + ih - rr);
  s.quadraticCurveTo(x + iw, y + ih, x + iw - rr, y + ih);
  s.lineTo(x + rr, y + ih);
  s.quadraticCurveTo(x, y + ih, x, y + ih - rr);
  s.lineTo(x, y + rr);
  s.quadraticCurveTo(x, y, x + rr, y);
  const g = new THREE.ExtrudeGeometry(s, {depth: Math.max(0.001, d - 2 * b), bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 5, curveSegments: 10});
  g.center();
  return g;
};

const roundedDisc = (radius: number, height: number, r: number) => {
  const pts: THREE.Vector2[] = [new THREE.Vector2(0, -height / 2)];
  for (let i = 0; i <= 8; i++) {
    const a = -Math.PI / 2 + (i / 8) * (Math.PI / 2);
    pts.push(new THREE.Vector2(radius - r + Math.cos(a) * r, -height / 2 + r + Math.sin(a) * r));
  }
  for (let i = 0; i <= 8; i++) {
    const a = (i / 8) * (Math.PI / 2);
    pts.push(new THREE.Vector2(radius - r + Math.cos(a) * r, height / 2 - r + Math.sin(a) * r));
  }
  pts.push(new THREE.Vector2(0, height / 2));
  return new THREE.LatheGeometry(pts, 72);
};

const shadowTexture = () => {
  const n = 128;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const d = Math.hypot((x - 63.5) / 63.5, (y - 63.5) / 63.5);
      const i = (y * n + x) * 4;
      data[i] = 21;
      data[i + 1] = 45;
      data[i + 2] = 38;
      data[i + 3] = Math.round(Math.pow(Math.max(0, 1 - d), 1.5) * 255);
    }
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
};

const Gloss: React.FC<{color: string; rough?: number}> = ({color, rough = 0.24}) => (
  <meshPhysicalMaterial color={color} roughness={rough} metalness={0.05} clearcoat={1} clearcoatRoughness={0.12} />
);

const CameraRig: React.FC<{angle: number; distance: number}> = ({angle, distance}) => {
  const camera = useThree((s) => s.camera);
  useLayoutEffect(() => {
    camera.position.set(Math.sin(angle) * distance, 1.45, Math.cos(angle) * distance);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
  }, [camera, angle, distance]);
  return null;
};

type StageProps = {
  frame: number;
  fps: number;
  beats: Beats;
  textures: (THREE.Texture | null)[];
  bloomAt: number;
  colourAt: number[];
  flowAt: number[];
};

export const Stage: React.FC<StageProps> = ({frame, fps, beats, textures, bloomAt, colourAt, flowAt}) => {
  const {b1, b2, b3, b4, b5, b6} = beats;
  const geo = useMemo(
    () => ({
      pedestal: roundedDisc(1.02, 0.56, 0.2),
      base: roundedDisc(0.78, 0.2, 0.09),
      cap: roundedDisc(0.17, 0.2, 0.05),
      bottle: roundedDisc(0.31, 0.95, 0.18),
      jar: roundedDisc(0.24, 0.34, 0.08),
      box: roundedBox(0.44, 0.68, 0.34, 0.07),
      cube: roundedBox(0.8, 0.8, 0.8, 0.14),
      card: roundedBox(0.6, 1.03, 0.07, 0.03),
      shadow: shadowTexture(),
    }),
    [],
  );

  const sp = (at: number, damping = 14) => spring({frame: frame - at, fps, config: {damping, stiffness: 110, mass: 0.8}});

  // Match cut: the display folds into a miniature cube, then blooms out again.
  const bloom = frame < b1 ? 1 : frame < bloomAt ? interpolate(frame, [b1, b1 + 8], [1, 0], clamp) : sp(bloomAt, 12);
  const cubeScale = frame < b1 ? 0 : frame < bloomAt ? sp(b1 + 2, 11) : interpolate(frame, [bloomAt, bloomAt + 12], [1, 0], clamp);

  const flow = interpolate(frame, [b5, b5 + 14], [0, 1], clamp) * (frame < b6 ? 1 : 0);
  const cur = sp(flowAt[0] - 4, 18) + sp(flowAt[1] - 4, 18) + sp(flowAt[2] - 4, 18);

  let accent = C.orange;
  if (frame >= colourAt[0] && frame < colourAt[1]) accent = C.blue;
  else if (frame >= colourAt[1] && frame < colourAt[2]) accent = '#23705F';

  const starts = [0, b1, b2, b3, b4, b5, b6];
  let beat = 0;
  starts.forEach((s, i) => {
    if (frame >= s) beat = i;
  });
  const beatStart = starts[beat];
  const beatEnd = beat < 6 ? starts[beat + 1] : beatStart + 240;
  const push = interpolate(frame, [beatStart, beatEnd], [0, 1], clamp);
  const from = [9.7, 9.3, 9.0, 9.5, 9.3, 9.2, 9.5][beat];
  const to = [8.8, 8.6, 8.6, 8.8, 8.7, 8.9, 8.9][beat];
  const distance = from + (to - from) * push;
  const angle = Math.sin(frame / 72) * 0.2 * (1 - flow * 0.8);

  const bob = Math.sin(frame / 24) * 0.055;
  const orbit = interpolate(frame, [b3, b4 + 10], [0, Math.PI * 2], {...clamp, easing: (t) => t * t * (3 - 2 * t)});
  const hero = 1 - flow;
  const productScale = Math.max(0.001, bloom * hero);
  const ctaLift = frame >= b6 ? sp(b6, 16) : 1;

  return (
    <>
      <CameraRig angle={angle} distance={distance} />
      <ambientLight intensity={1.15} />
      <hemisphereLight args={['#FFF8EA', '#35584F', 0.65]} />
      <directionalLight position={[-3.5, 5, 4]} intensity={1.65} color="#FFF2DF" castShadow shadow-mapSize-width={1024} shadow-mapSize-height={1024} shadow-camera-left={-3} shadow-camera-right={3} shadow-camera-top={3} shadow-camera-bottom={-3} shadow-bias={-0.0004} shadow-normalBias={0.02} />
      <directionalLight position={[4, 2, -3]} intensity={2} color={C.blue} />
      <directionalLight position={[4, 1, 4]} intensity={0.35} color="#FFFFFF" />
      <pointLight position={[-1.8, 0.6, 2.2]} intensity={5} color="#FFD1B5" />
      <pointLight position={[1.4, 1.8, 1.6]} intensity={4} color="#FFFFFF" />

      {/* contact shadow */}
      <mesh position={[0, -2.03, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={1 - bob * 1.4}>
        <planeGeometry args={[3.2, 2.5]} />
        <meshBasicMaterial map={geo.shadow} transparent opacity={0.55 * Math.max(0.25, Math.min(1, bloom))} depthWrite={false} />
      </mesh>

      <group position={[0, bob, 0]}>
        {/* sculptural pedestal */}
        <group scale={Math.max(0.001, bloom)} position={[0, -0.25 * (1 - Math.min(1, bloom)), 0]} rotation={[0, frame * 0.012, 0]}>
          <mesh geometry={geo.pedestal} position={[0, -1.18, 0]} castShadow receiveShadow>
            <Gloss color={accent} />
          </mesh>
          <mesh position={[0, -1.18, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[1.022, 0.018, 12, 96]} />
            <Gloss color={C.ivory} />
          </mesh>
          <mesh position={[0, -0.895, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.72, 0.014, 10, 96]} />
            <meshStandardMaterial color="#FFC29E" roughness={0.3} />
          </mesh>
          <mesh geometry={geo.base} position={[0, -1.66, 0]} castShadow>
            <Gloss color={C.teal} />
          </mesh>
        </group>

        {/* product sculpture */}
        <group position={[0, -0.9, 0]} scale={productScale} rotation={[0, Math.sin(frame / 38) * 0.42, 0]}>
          <group position={[0.02, 0, -0.08]}>
            <mesh geometry={geo.bottle} position={[0, 0.475, 0]} castShadow receiveShadow>
              <Gloss color={C.teal} rough={0.18} />
            </mesh>
            <mesh geometry={geo.cap} position={[0, 1.05, 0]} castShadow>
              <Gloss color={C.ivory} />
            </mesh>
            <mesh position={[0, 0.48, 0]}>
              <cylinderGeometry args={[0.315, 0.315, 0.3, 64, 1, true]} />
              <Gloss color={C.ivory} rough={0.4} />
            </mesh>
          </group>
          <mesh geometry={geo.box} position={[-0.53, 0.34, 0.16]} rotation={[0, 0.4, 0]} castShadow receiveShadow>
            <Gloss color={C.blue} />
          </mesh>
          <mesh geometry={geo.jar} position={[0.5, 0.17, 0.28]} castShadow receiveShadow>
            <Gloss color={C.ivory} />
          </mesh>
          <mesh position={[0.5, 0.54 + Math.sin(frame / 17) * 0.05, 0.28]} castShadow>
            <sphereGeometry args={[0.19, 40, 32]} />
            <Gloss color={accent} rough={0.14} />
          </mesh>
        </group>

        {/* layered rings */}
        <group position={[0, -0.2, -0.15]} scale={Math.max(0.001, bloom * hero * ctaLift)}>
          <mesh rotation={[Math.PI / 2 - 0.3, Math.sin(frame / 40) * 0.18, frame * 0.02]}>
            <torusGeometry args={[1.14, 0.035, 16, 128]} />
            <Gloss color={accent} />
          </mesh>
          <mesh rotation={[Math.sin(frame / 55) * 0.22, frame * 0.014, 0]} position={[0, 0.15, -0.35]}>
            <torusGeometry args={[1.08, 0.022, 12, 128]} />
            <Gloss color={C.blue} />
          </mesh>
          <mesh rotation={[Math.PI / 2 + 0.18, -0.2, -frame * 0.015]}>
            <torusGeometry args={[1.32, 0.012, 10, 128]} />
            <Gloss color={C.teal} />
          </mesh>
          {[0, 1, 2].map((i) => {
            const a = frame * 0.025 + (i * Math.PI * 2) / 3;
            return (
              <mesh key={i} position={[Math.cos(a) * 1.14, Math.sin(a) * 0.36, Math.sin(a) * 1.08]}>
                <icosahedronGeometry args={[0.09, i]} />
                <Gloss color={[C.blue, C.teal, C.orange][i]} />
              </mesh>
            );
          })}
        </group>
      </group>

      {/* miniature idea cube */}
      {cubeScale > 0.01 ? (
        <group position={[0, -0.45 + Math.sin(frame / 12) * 0.05, 0.2]} scale={cubeScale}>
          <mesh geometry={geo.cube} rotation={[0.45 + frame * 0.025, frame * 0.055, 0.15]} castShadow>
            <Gloss color={C.orange} rough={0.16} />
          </mesh>
        </group>
      ) : null}

      {/* bloom shock rings */}
      {frame >= bloomAt && frame < bloomAt + 26 ? (
        <mesh position={[0, -0.35, 0]} scale={interpolate(frame, [bloomAt, bloomAt + 26], [0.3, 2.3], clamp)}>
          <torusGeometry args={[1, 0.018, 10, 96]} />
          <meshBasicMaterial color={C.orange} transparent opacity={interpolate(frame, [bloomAt, bloomAt + 26], [0.9, 0], clamp)} />
        </mesh>
      ) : null}

      {/* portrait campaign cards: orbit, then 3D showcase carousel */}
      {textures.map((tex, i) => {
        const theta = Math.PI / 4 + (i * Math.PI) / 2 + Math.sin(frame / 55) * 0.16 + orbit;
        const ox = Math.sin(theta) * 1.7;
        const oz = Math.cos(theta) * 1.25 - 0.1;
        const oy = -0.1 - Math.cos(theta) * 0.72 + Math.sin(frame / 26 + i * 1.7) * 0.05;
        const k = i - cur;
        const near = Math.max(0, 1 - Math.abs(k));
        const fx = k * 1.2;
        const fz = 0.9 - Math.min(Math.abs(k), 2) * 1.1;
        const fy = -0.08 + near * Math.sin(frame / 25) * 0.035;
        const ry = -Math.sin(theta) * 0.45 * (1 - flow) + (-Math.max(-1, Math.min(1, k)) * 0.55 + near * Math.sin(frame / 34) * 0.08) * flow;
        const orbitScale = frame >= b6 ? 0.8 : 1;
        const scale = Math.max(0.001, Math.min(1.1, bloom) * (orbitScale * (1 - flow) + (1.2 + near * 0.55) * flow));
        return (
          <group key={i} position={[ox + (fx - ox) * flow, oy + (fy - oy) * flow, oz + (fz - oz) * flow]} rotation={[0, ry, Math.sin(theta) * -0.05 * (1 - flow)]} scale={scale}>
            <mesh geometry={geo.card} castShadow>
              <Gloss color={C.white} rough={0.35} />
            </mesh>
            <mesh position={[0, 0, 0.042]}>
              <planeGeometry args={[0.54, 0.96]} />
              <meshBasicMaterial color={tex ? '#FFFFFF' : C.teal} map={tex} toneMapped={false} />
            </mesh>
          </group>
        );
      })}

      {/* deterministic studio particles */}
      {Array.from({length: 34}, (_, i) => {
        const u = (i * 0.618034) % 1;
        const v = (i * 0.754877) % 1;
        const w = (i * 0.569841) % 1;
        const y = -1.7 + ((v * 3.4 + frame * (0.0025 + w * 0.0025)) % 3.4);
        return (
          <mesh key={i} position={[(u - 0.5) * 4.2 + Math.sin(frame / 45 + i) * 0.08, y, -2.4 + w * 2]}>
            <sphereGeometry args={[0.012 + w * 0.018, 10, 8]} />
            <meshBasicMaterial color={[C.orange, C.blue, C.teal][i % 3]} transparent opacity={0.55} />
          </mesh>
        );
      })}
    </>
  );
};
