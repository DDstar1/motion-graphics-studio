import React, {useEffect, useState} from 'react';
import {AbsoluteFill, Audio, Composition, Img, cancelRender, continueRender, delayRender, staticFile, useCurrentFrame} from 'remotion';
import {ThreeCanvas} from '@remotion/three';
import * as THREE from 'three';
import {Studio} from './Studio';
import {Titles} from './Titles';
import {getTiming, ease, type Input, type Timing} from './timing';

const paths: Record<string,string> = {brand:'assets/ref-brand.webp',gym:'assets/ref-gym.webp',skincare:'assets/ref-skincare.webp',delivery:'assets/ref-delivery.webp',aurasound:'assets/ref-aurasound.webp'};

function resolveAssets(references:unknown) {
  const refs = Array.isArray(references) ? references : [];
  const resolve = (name:string) => {
    const entry = refs.find((item:unknown) => {
      if (!item || typeof item !== 'object') return false;
      const r = item as Record<string,unknown>;
      return typeof r.id === 'string' && r.id === name && (r.file === paths[name] || r.assetPath === paths[name]);
    });
    const path = entry && entry.file === paths[name] ? entry.file : paths[name];
    return staticFile(path);
  };
  return {logo:resolve('brand'),cards:['gym','skincare','delivery','aurasound'].map(resolve)};
}

const usePortraits = (urls:string[]) => {
  const [images,setImages] = useState<THREE.Texture[] | null>(null);
  const [handle] = useState(() => delayRender('Loading local portrait campaign materials'));
  const key = urls.join('|');
  useEffect(() => {
    let active = true;
    const loader = new THREE.TextureLoader();
    const textures:THREE.Texture[] = [];
    Promise.all(urls.map(url => loader.loadAsync(url).then(tex => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      textures.push(tex);
      return tex;
    }))).then(result => {
      if (!active) return;
      setImages(result);
      continueRender(handle);
    }).catch(err => {if(active) cancelRender(err);});
    return () => {active=false; textures.forEach(tex=>tex.dispose());};
  },[key,handle]);
  return images;
};

const Backdrop:React.FC<{t:number;timing:Timing}> = ({t,timing}) => {
  const shift = Math.sin(t*.39)*4;
  const close = ease(t,timing.tryIt-.3,timing.tryIt+.5);
  return <AbsoluteFill style={{backgroundColor:'#F7F3E9',overflow:'hidden'}}>
    <AbsoluteFill style={{background:`radial-gradient(ellipse 88% 63% at ${44+shift}% 37%, #fffef9 0%, #fbf8ef 51%, #f7f3e9 76%, #eae3d6 115%)`}}/>
    <AbsoluteFill style={{background:`radial-gradient(ellipse 82% 27% at 50% ${74+close*3}%, rgba(209,191,160,.26), rgba(251,248,237,.03) 74%, transparent 100%)`}}/>
    <AbsoluteFill style={{background:'linear-gradient(105deg, rgba(255,255,255,.28), transparent 49%, rgba(199,181,150,.045))'}}/>
  </AbsoluteFill>;
};

const Film:React.FC<Input> = ({words,references,narrationFile}) => {
  const frame = useCurrentFrame();
  const t = frame/30;
  const timing = getTiming(words);
  const assets = resolveAssets(references);
  const textures = usePortraits(assets.cards);
  const wipe = ease(t,timing.describe-.39,timing.describe-.055);
  const wipeOut = ease(t,timing.describe-.05,timing.describe+.32);
  const radius = 1300*wipe;
  const inner = 1400*wipeOut;
  const narration = narrationFile === 'assets/narration.m4a' ? narrationFile : 'assets/narration.m4a';
  return <AbsoluteFill style={{background:'#F7F3E9',overflow:'hidden'}}>
    <Backdrop t={t} timing={timing}/>
    <ThreeCanvas width={1080} height={1920} camera={{position:[0,0,9],fov:40,near:.1,far:70}} gl={{alpha:true,antialias:true,powerPreference:'high-performance'}} style={{position:'absolute',inset:0,background:'transparent'}}>
      <Studio t={t} timing={timing} textures={textures}/>
    </ThreeCanvas>
    <Titles t={t} timing={timing} logo={assets.logo}/>
    {wipe>0 && wipeOut<1 ? <AbsoluteFill style={{pointerEvents:'none'}}>
      <svg width={1080} height={1920} viewBox="0 0 1080 1920">
        <circle cx={520} cy={1060} r={(radius+inner)/2} stroke="#153C35" strokeWidth={Math.max(0,radius-inner)} fill="none"/>
        {inner>0 ? <circle cx={520} cy={1060} r={inner} stroke="#F56935" strokeWidth={12*(1-wipeOut)} fill="none"/> : null}
      </svg>
    </AbsoluteFill> : null}
    <Audio src={staticFile(narration)}/>
    <Audio src={staticFile('assets/background-music.mp3')} volume={0.12}/>
  </AbsoluteFill>;
};

export const Root:React.FC = () => <Composition id="Motion" component={Film} width={1080} height={1920} fps={30} durationInFrames={810} defaultProps={{durationInFrames:810,words:[],scenes:[],references:[],narrationFile:'assets/narration.m4a'} as Input} calculateMetadata={({props})=>({durationInFrames:typeof props.durationInFrames==='number' && Number.isFinite(props.durationInFrames) && props.durationInFrames>0 ? Math.round(props.durationInFrames) : 810})}/>;
