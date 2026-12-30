import React, {useEffect, useState} from 'react';
import {AbsoluteFill, Audio, Img, continueRender, delayRender, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {ThreeCanvas} from '@remotion/three';
import * as THREE from 'three';
import {Stage} from './Stage';
import {Beats, C, FONT} from './theme';

export type AdProps = {
  words?: unknown;
  scenes?: unknown;
  narrationFile?: unknown;
  references?: unknown;
  durationInFrames?: number;
};

type Word = {start: number; end: number};

const FALLBACK: Word[] = [
  [0.03, 0.21], [0.21, 0.53], [0.53, 0.75], [0.75, 1.05], [1.05, 1.41], [1.41, 1.65], [1.65, 2.17], [2.17, 2.67],
  [3.19, 3.25], [3.25, 3.59], [3.59, 3.87], [3.87, 4.29], [4.29, 4.49], [4.49, 4.89], [4.89, 5.17], [5.17, 5.53], [5.53, 5.73], [5.73, 6.37],
  [6.81, 6.91], [6.91, 7.55], [7.55, 7.87], [7.87, 8.57], [8.57, 8.95], [8.95, 9.73], [9.73, 10.01], [10.01, 10.63],
  [11.05, 11.41], [11.41, 11.71], [12.13, 12.65], [12.65, 13.01], [13.01, 13.29], [13.29, 13.41], [13.41, 13.87],
  [14.17, 14.41], [14.41, 14.61], [14.61, 15.15], [15.15, 15.89], [15.89, 16.15], [16.15, 16.37], [16.37, 16.61], [16.61, 16.85], [16.85, 17.37],
  [17.71, 17.91], [17.91, 18.15], [18.15, 18.39], [18.39, 18.89], [19.25, 19.33], [19.33, 19.53], [19.53, 19.75], [19.75, 20.15],
  [20.15, 20.38], [20.38, 20.62], [20.62, 20.85], [20.85, 21.2], [21.2, 21.56], [21.56, 21.91],
].map(([start, end]) => ({start, end}));

const CARD_IDS = ['gym', 'skincare', 'delivery', 'aurasound'];
const CARD_NAMES = ['CHARLIE’S GYM', 'GLOWUP SKINCARE', 'SWIFTHAUL', 'AURASOUND'];

const assetFor = (references: unknown, id: string): string => {
  const refs: unknown[] = Array.isArray(references) ? references : [];
  const found = refs.find((r) => !!r && typeof r === 'object' && (r as {id?: unknown}).id === id) as {file?: unknown; assetPath?: unknown} | undefined;
  if (found && typeof found.file === 'string') return found.file;
  if (found && typeof found.assetPath === 'string') return found.assetPath;
  return `assets/ref-${id}.webp`;
};

const useCardTextures = (paths: string[]) => {
  const [handle] = useState(() => delayRender('Loading campaign textures'));
  const [textures, setTextures] = useState<(THREE.Texture | null)[] | null>(null);
  const key = paths.join('|');
  useEffect(() => {
    let cancelled = false;
    const loader = new THREE.TextureLoader();
    Promise.all(
      key.split('|').map(
        (p) =>
          new Promise<THREE.Texture | null>((resolve) => {
            loader.load(
              staticFile(p),
              (t) => {
                t.colorSpace = THREE.SRGBColorSpace;
                t.anisotropy = 4;
                resolve(t);
              },
              undefined,
              () => resolve(null),
            );
          }),
      ),
    ).then((t) => {
      if (!cancelled) setTextures(t);
    });
    return () => {
      cancelled = true;
    };
  }, [key]);
  useEffect(() => {
    if (textures) continueRender(handle);
  }, [textures, handle]);
  return textures;
};

const Line: React.FC<{text: string; at: number; size?: number; color?: string}> = ({text, at, size, color = C.teal}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const s = spring({frame: frame - at, fps, config: {damping: 15, stiffness: 170, mass: 0.7}});
  const fontSize = size ?? Math.min(150, Math.floor(780 / (text.length * 0.69)));
  return (
    <div style={{overflow: 'hidden', height: fontSize * 1.1, display: 'flex', justifyContent: 'center'}}>
      <div style={{fontSize, lineHeight: 1.1, fontWeight: 900, color, whiteSpace: 'nowrap', letterSpacing: -fontSize * 0.025, transform: `translateY(${(1 - s) * 110}%)`, opacity: frame >= at ? 1 : 0}}>
        {text}
      </div>
    </div>
  );
};

const Head: React.FC<{children: React.ReactNode; top?: number}> = ({children, top = 190}) => (
  <div style={{position: 'absolute', left: 140, width: 800, top, textAlign: 'center'}}>{children}</div>
);

const Logo: React.FC<{file: string; size: number}> = ({file, size}) => (
  <div style={{width: size, height: size, borderRadius: size * 0.24, background: '#FFFFFF', boxShadow: '0 12px 30px rgba(21,60,53,0.16)', overflow: 'hidden', flexShrink: 0}}>
    <Img src={staticFile(file)} style={{width: '100%', height: '100%', objectFit: 'contain'}} />
  </div>
);

const Pop: React.FC<{at: number; children: React.ReactNode; style?: React.CSSProperties}> = ({at, children, style}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const s = spring({frame: frame - at, fps, config: {damping: 14, stiffness: 150}});
  return <div style={{...style, opacity: Math.min(1, s * 1.4), transform: `translateY(${(1 - s) * 40}px) scale(${0.9 + s * 0.1})`}}>{children}</div>;
};

export const Ad: React.FC<AdProps> = ({words, narrationFile, references}) => {
  const frame = useCurrentFrame();
  const {fps, durationInFrames} = useVideoConfig();
  const input: unknown[] = Array.isArray(words) ? words : [];
  const timed: Word[] = FALLBACK.map((f, i) => {
    const w = input[i] as {start?: unknown; end?: unknown} | undefined;
    return w && typeof w.start === 'number' && typeof w.end === 'number' ? {start: w.start, end: w.end} : f;
  });
  const at = (i: number) => Math.round(timed[i].start * fps);
  const beats: Beats = {b1: at(8) - 3, b2: at(18) - 3, b3: at(22) - 2, b4: at(26) - 3, b5: at(33) - 3, b6: at(46) - 3};
  const {b1, b2, b3, b4, b5, b6} = beats;
  const logo = assetFor(references, 'brand');
  const textures = useCardTextures(CARD_IDS.map((id) => assetFor(references, id)));

  const music = (f: number) => {
    const t = f / fps;
    let d = 10;
    for (const w of timed) {
      const dist = t < w.start ? w.start - t : t > w.end ? t - w.end : 0;
      if (dist < d) d = dist;
    }
    const duck = interpolate(d, [0.08, 0.6], [0.09, 0.35], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
    const fade = interpolate(f, [durationInFrames - 60, durationInFrames - 1], [1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
    return duck * fade;
  };

  const narration = typeof narrationFile === 'string' && narrationFile ? narrationFile : 'assets/narration.m4a';
  const featured = frame < at(36) ? 0 : frame < at(38) ? 1 : frame < at(41) ? 2 : 3;
  const prompt = 'A bold promo for my business…';
  const typed = prompt.slice(0, Math.max(0, Math.floor((frame - b4 - 6) * 0.85)));
  const haloColor = frame >= at(19) && frame < at(20) ? 'rgba(49,93,220,0.22)' : 'rgba(245,105,53,0.20)';

  return (
    <AbsoluteFill style={{background: C.ivory, fontFamily: FONT, overflow: 'hidden'}}>
      <AbsoluteFill style={{background: 'radial-gradient(ellipse 900px 700px at 50% 56%, #FFFFFF 0%, rgba(255,255,255,0) 75%), linear-gradient(180deg, #F7F3E9 0%, #F7F3E9 62%, #EBE3D0 100%)'}} />
      <div style={{position: 'absolute', left: 80, top: 650, width: 920, height: 920, borderRadius: 460, background: `radial-gradient(circle, ${haloColor} 0%, rgba(245,105,53,0) 68%)`}} />
      <svg width={1080} height={1920} style={{position: 'absolute'}}>
        <circle cx={540} cy={1060} r={500} fill="none" stroke={C.teal} strokeOpacity={0.08} strokeWidth={2} />
        <circle cx={540} cy={1060} r={610} fill="none" stroke={C.blue} strokeOpacity={0.12} strokeWidth={2} strokeDasharray="4 22" strokeDashoffset={-frame * 0.8} />
        <path d="M0 1690 Q540 1570 1080 1690 L1080 1920 L0 1920 Z" fill={C.teal} />
        <path d="M0 1690 Q540 1570 1080 1690" fill="none" stroke={C.orange} strokeWidth={6} />
      </svg>

      {textures ? (
        <AbsoluteFill>
          <ThreeCanvas width={1080} height={1920} flat shadows camera={{position: [0, 0, 9], fov: 40}}>
            <Stage frame={frame} fps={fps} beats={beats} textures={textures} bloomAt={at(11) - 4} colourAt={[at(19), at(20), at(21)]} flowAt={[at(36), at(38), at(41)]} />
          </ThreeCanvas>
        </AbsoluteFill>
      ) : null}

      {frame < b1 && (
        <Head>
          <Line text="STOP THE" at={-8} size={130} />
          <Line text="SCROLL" at={-5} size={182} color={C.orange} />
        </Head>
      )}

      {frame >= b1 && frame < b2 && (
        frame < at(11) ? (
          <Head top={230}>
            <Line text="ONE IDEA" at={b1} color={C.teal} />
            <Pop at={at(10)} style={{fontSize: 90, color: C.orange, fontWeight: 900}}>↓</Pop>
          </Head>
        ) : (
          <Head>
            <Line text="YOUR BRAND" at={at(11)} />
            <Line text="IN MOTION" at={at(11) + 6} color={C.orange} />
            <Pop at={at(13)} style={{marginTop: 14, fontSize: 34, fontWeight: 700, color: C.teal, letterSpacing: 3}}>VIDEO THAT GETS NOTICED</Pop>
          </Head>
        )
      )}

      {frame >= b2 && frame < b3 && (
        <Head>
          {frame < at(20) ? (
            <>
              <Line text="YOUR" at={b2} size={120} />
              <Line text="COLOURS." at={at(19) - 3} color={C.blue} />
            </>
          ) : (
            <>
              <Line text="YOUR" at={at(20)} size={120} />
              <Line text="MESSAGE." at={at(21) - 3} color={C.orange} />
            </>
          )}
          <div style={{display: 'flex', justifyContent: 'center', gap: 24, marginTop: 24}}>
            {[C.orange, C.blue, C.teal].map((col, i) => (
              <Pop key={col} at={b2 + 5 + i * 4}>
                <div style={{width: 54, height: 54, borderRadius: 27, background: col, border: '6px solid #FFFFFF', boxShadow: '0 8px 18px rgba(21,60,53,0.25)'}} />
              </Pop>
            ))}
          </div>
        </Head>
      )}

      {frame >= b3 && frame < b4 && (
        <Head>
          <Line text="YOUR" at={b3} size={104} />
          <Line text="BUSINESS," at={at(23) - 3} />
          <Line text="IN MOTION" at={at(24) - 2} color={C.orange} />
        </Head>
      )}

      {frame >= b4 && frame < b5 && (
        <>
          {frame < at(28) - 3 ? (
            <Head top={240}>
              <Line text="DESCRIBE IT." at={b4 + 2} />
            </Head>
          ) : (
            <Head top={170}>
              <Pop at={at(28) - 3} style={{display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 22, marginBottom: 12}}>
                <Logo file={logo} size={130} />
                <div style={{fontSize: 62, fontWeight: 900, color: C.teal}}>Weavemotion</div>
              </Pop>
              <Line text="BRINGS IT" at={at(29)} size={100} />
              <Line text="TO LIFE." at={at(31)} size={118} color={C.orange} />
            </Head>
          )}
          <Pop at={b4 + 4} style={{position: 'absolute', left: 140, width: 800, top: 1470, height: 100, borderRadius: 50, background: C.white, boxShadow: '0 16px 40px rgba(21,60,53,0.2)', display: 'flex', alignItems: 'center', paddingLeft: 40, boxSizing: 'border-box'}}>
            <div style={{fontSize: 36, color: C.teal, fontWeight: 700, whiteSpace: 'nowrap'}}>{typed}</div>
            <div style={{width: 4, height: 44, marginLeft: 6, background: C.orange, opacity: Math.floor(frame / 10) % 2 === 0 ? 1 : 0.2}} />
            <div style={{position: 'absolute', right: 12, width: 76, height: 76, borderRadius: 38, background: C.orange, color: '#FFFFFF', fontSize: 44, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>↑</div>
          </Pop>
        </>
      )}

      {frame >= b5 && frame < b6 && (
        <>
          <Head>
            {frame < at(42) - 3 ? (
              <>
                <Line text="READY FOR" at={b5 + 4} size={74} />
                <Line text="YOUR NEXT" at={b5 + 8} size={108} />
                <Line text="BIG LAUNCH" at={b5 + 12} size={104} color={C.orange} />
              </>
            ) : (
              <>
                <Line text="MAKE YOUR" at={at(42) - 3} size={108} />
                <Line text="NEXT MOVE." at={at(44) - 3} size={108} color={C.orange} />
              </>
            )}
          </Head>
          <div style={{position: 'absolute', left: 140, width: 800, top: 1370, textAlign: 'center'}}>
            <span style={{display: 'inline-block', padding: '12px 28px', borderRadius: 40, background: C.teal, color: C.ivory, fontSize: 28, fontWeight: 700, letterSpacing: 2}}>EXAMPLE · {CARD_NAMES[featured]}</span>
          </div>
          <div style={{position: 'absolute', left: 140, width: 800, top: 1470, display: 'flex', justifyContent: 'center', gap: 20}}>
            {[{t: 'ADS', a: at(35), c: C.orange}, {t: 'SOCIALS', a: at(36), c: C.blue}, {t: 'LAUNCHES', a: at(41), c: C.teal}].map((p) => (
              <Pop key={p.t} at={p.a} style={{padding: '22px 34px', borderRadius: 18, background: p.c, color: '#FFFFFF', fontSize: 40, fontWeight: 900}}>{p.t}</Pop>
            ))}
          </div>
        </>
      )}

      {frame >= b6 && (
        <>
          <Head top={170}>
            <div style={{display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 22, marginBottom: 28, transform: `scale(${1 + Math.sin((frame - b6) / 14) * 0.02})`}}>
              <Logo file={logo} size={150} />
              <div style={{fontSize: 66, fontWeight: 900, color: C.teal}}>Weavemotion</div>
            </div>
            <Line text="TRY IT FREE" at={b6 + 5} size={116} color={C.orange} />
          </Head>
          <Pop at={b6 + 14} style={{position: 'absolute', left: 140, width: 800, top: 1440}}>
            <div style={{height: 122, borderRadius: 61, background: C.teal, color: C.ivory, fontSize: 64, fontWeight: 900, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: `0 18px 44px rgba(21,60,53,0.35), 0 0 0 ${8 + Math.sin(frame / 9) * 5}px rgba(245,105,53,0.35)`}}>
              weavemotion.xyz
            </div>
          </Pop>
        </>
      )}

      {frame < b4 && (
        <div style={{position: 'absolute', left: 140, width: 800, top: 1500, display: 'flex', justifyContent: 'center'}}>
          <div style={{display: 'flex', alignItems: 'center', gap: 16, padding: '10px 30px 10px 12px', borderRadius: 50, background: 'rgba(255,253,248,0.95)'}}>
            <Logo file={logo} size={58} />
            <div style={{fontSize: 32, fontWeight: 900, color: C.teal}}>Weavemotion</div>
          </div>
        </div>
      )}

      {[b4, b5, b6].map((b) => {
        const p = (frame - (b - 9)) / 18;
        if (p <= 0 || p >= 1) return null;
        const x = interpolate(p, [0, 0.5, 1], [-1950, -210, 1530]);
        return (
          <React.Fragment key={b}>
            <div style={{position: 'absolute', top: -50, left: x, width: 1500, height: 2020, background: C.teal, transform: 'skewX(-8deg)'}} />
            <div style={{position: 'absolute', top: -50, left: x + 1500, width: 100, height: 2020, background: C.orange, transform: 'skewX(-8deg)'}} />
            <div style={{position: 'absolute', top: -50, left: x - 60, width: 60, height: 2020, background: C.blue, transform: 'skewX(-8deg)'}} />
          </React.Fragment>
        );
      })}

      <Audio src={staticFile(narration)} />
      <Audio src={staticFile('assets/background-music.mp3')} volume={music} loop />
    </AbsoluteFill>
  );
};
