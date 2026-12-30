import React, {useLayoutEffect, useMemo} from 'react';
import {useThree} from '@react-three/fiber';
import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {clamp,ease,mix,pop,pulse,type Timing} from './timing';

const orange='#F56935', bright='#FF7741', teal='#153C35', blue='#315DDC', cream='#FFF9E9';
const PI=Math.PI;
type V=[number,number,number];
const satin = {roughness:.285,metalness:.07};

function Camera({yaw,pitch,distance,focus}:{yaw:number;pitch:number;distance:number;focus:number}) {
  const cam=useThree(state=>state.camera);
  useLayoutEffect(()=>{
    cam.position.set(Math.sin(yaw)*Math.cos(pitch)*distance,focus+Math.sin(pitch)*distance,Math.cos(yaw)*Math.cos(pitch)*distance);
    cam.lookAt(0,focus,0);
    cam.updateMatrixWorld();
  },[cam,yaw,pitch,distance,focus]);
  return null;
}

function Disc({r,h,bevel,y,color,rough=.26,metal=.07}:{r:number;h:number;bevel:number;y:number;color:string;rough?:number;metal?:number}) {
  const geometry=useMemo(()=>{
    const points=[new THREE.Vector2(0,-h/2),new THREE.Vector2(r-bevel,-h/2)];
    for(let i=1;i<=9;i++){
      const a=-PI/2+i*PI/18;
      points.push(new THREE.Vector2(r-bevel+Math.cos(a)*bevel,-h/2+bevel+Math.sin(a)*bevel));
    }
    points.push(new THREE.Vector2(r,h/2-bevel));
    for(let i=1;i<=9;i++){
      const a=i*PI/18;
      points.push(new THREE.Vector2(r-bevel+Math.cos(a)*bevel,h/2-bevel+Math.sin(a)*bevel));
    }
    points.push(new THREE.Vector2(0,h/2));
    return new THREE.LatheGeometry(points,112);
  },[r,h,bevel]);
  return <mesh geometry={geometry} position={[0,y,0]}><meshStandardMaterial color={color} roughness={rough} metalness={metal}/></mesh>;
}

function Box({size,radius,color,position=[0,0,0],rotation=[0,0,0],rough=.25}:{size:V;radius:number;color:string;position?:V;rotation?:V;rough?:number}) {
  const geom=useMemo(()=>new RoundedBoxGeometry(size[0],size[1],size[2],5,radius),[size[0],size[1],size[2],radius]);
  return <mesh position={position} rotation={rotation} geometry={geom}><meshStandardMaterial color={color} roughness={rough} metalness={.055}/></mesh>;
}

function Ring({r,tube,color,position=[0,0,0],rotation=[PI/2,0,0]}:{r:number;tube:number;color:string;position?:V;rotation?:V}) {
  return <mesh position={position} rotation={rotation}><torusGeometry args={[r,tube,20,112]}/><meshStandardMaterial color={color} roughness={.225} metalness={.13}/></mesh>;
}

function Ball({position,r,color}:{position:V;r:number;color:string}) {
  return <mesh position={position}><sphereGeometry args={[r,32,24]}/><meshStandardMaterial color={color} {...satin}/></mesh>;
}

const shadowMap = (()=>{
  const side=128;
  const pixels=new Uint8Array(side*side*4);
  for(let y=0;y<side;y++) for(let x=0;x<side;x++){
    const dx=(x+.5)/side*2-1,dy=(y+.5)/side*2-1;
    const d=dx*dx+dy*dy;
    const alpha=Math.pow(Math.max(0,1-d),2.7);
    const i=(y*side+x)*4;
    pixels[i]=pixels[i+1]=pixels[i+2]=255;
    pixels[i+3]=Math.round(alpha*255);
  }
  const tex=new THREE.DataTexture(pixels,side,side,THREE.RGBAFormat);
  tex.magFilter=THREE.LinearFilter;
  tex.minFilter=THREE.LinearFilter;
  tex.needsUpdate=true;
  return tex;
})();
function Shadow({position,w,d,alpha}:{position:V;w:number;d:number;alpha:number}) {
  return <mesh rotation={[-PI/2,0,0]} position={position} renderOrder={-1}><planeGeometry args={[w,d]}/><meshBasicMaterial map={shadowMap} transparent opacity={alpha} color="#59341F" depthWrite={false} toneMapped={false}/></mesh>;
}

function Play({color}:{color:string}) {
  const geometry=useMemo(()=>{
    const shape=new THREE.Shape();
    shape.moveTo(-.16,-.195);
    shape.quadraticCurveTo(-.16,-.265,-.095,-.23);
    shape.lineTo(.205,-.051);
    shape.quadraticCurveTo(.285,0,.205,.051);
    shape.lineTo(-.095,.23);
    shape.quadraticCurveTo(-.16,.265,-.16,.195);
    shape.closePath();
    return new THREE.ExtrudeGeometry(shape,{depth:.025,bevelEnabled:true,bevelSize:.015,bevelThickness:.012,bevelSegments:4,curveSegments:10});
  },[]);
  return <mesh geometry={geometry}><meshStandardMaterial color={color} roughness={.25} metalness={.04}/></mesh>;
}

function Cube({t,scale,turn}:{t:number;scale:number;turn:number}) {
  return <group scale={scale} rotation={[.18+.09*Math.sin(t*1.7),turn,.14*Math.sin(t*1.2)-.12]}>
    <Box size={[.71,.71,.71]} radius={.13} color={orange} rough={.19}/>
    <group position={[0,0,.36]} scale={.72}><Play color={cream}/></group>
    <group position={[.359,0,0]} rotation={[0,PI/2,0]} scale={.68}><Play color="#FFB28B"/></group>
  </group>;
}

function Product({t,weight}:{t:number;weight:number}) {
  return <group scale={weight} rotation={[.015,Math.sin(t*2.15)*.27,-.09]}>
    <Box size={[.88,1.26,.25]} radius={.12} color={cream} rough={.22}/>
    <group position={[0,.07,.13]} rotation={[PI/2,0,0]}>
      <Disc r={.29} h={.045} bevel={.018} y={0} color={orange}/>
    </group>
    <group position={[0,.07,.16]} scale={.69}><Play color={cream}/></group>
    <Box size={[.42,.038,.025]} radius={.012} color={teal} position={[0,-.396,.128]}/>
    <Box size={[.12,.038,.026]} radius={.012} color={blue} position={[-.15,-.396,.134]}/>
  </group>;
}

function Portrait({texture,index,t,timing:q}:{texture:THREE.Texture;index:number;t:number;timing:Timing}) {
  const i=index;
  const spread=ease(t,q.weave-.14,q.life+.05);
  const orbit=pop(t,q.life-.12,.88);
  const rotate=ease(t,q.socials-.24,q.socials+.62);
  const fan=ease(t,q.next-.32,q.launch+.1);
  const retract=ease(t,q.make-.39,q.make+.14);
  const unfold=pop(t,q.describe+.21+i*.045,.68);
  const angle=(i<2 ? (i===0?-.785:.785) : (i===2?2.356:3.927))+rotate*PI+.12*Math.sin((t-q.ads)*2.6);
  const front=(Math.cos(angle)+1)/2;
  const order=[0,3,1,2][i];
  const fx=[-1.258,-.428,.428,1.258][order];
  const fy=[.06,.25,.25,.06][order];
  const fz=[-.24,.12,.12,-.24][order];
  const x=mix(mix((i-1.5)*.16*spread,1.22*Math.sin(angle),orbit),fx,fan)*(1-retract);
  const z=mix(mix((i-1.5)*.095,.91*Math.cos(angle),orbit),fz,fan)*(1-retract);
  const y=mix(mix(.035+i*.025,.12+.32*(1-front)+Math.sin(t*2.4+i)*.033,orbit),fy,fan)-retract*.67;
  const reveal=ease(t,q.weave-.05+i*.09,q.life+.1);
  const yaw=mix(mix(1.42-(i-1.5)*.16*spread,-.23*Math.sin(angle),reveal),-.17*Math.sign(fx),fan);
  const width=mix(mix(.64,.72+.22*front,orbit),.795,fan);
  const size=width*(1-.83*retract);
  const aspect=texture.image && texture.image.width ? texture.image.height/texture.image.width : 16/9;
  const cardH=aspect;
  return <group position={[x,y,z]} rotation={[-.04,mix(yaw,1.57,retract),mix((i-1.5)*-.115*spread,.035*Math.sin(angle),orbit)*(1-fan)]} scale={[size*Math.max(.055,unfold),size*Math.max(.06,unfold),size]}>
    <Box size={[1.07,cardH+.07,.087]} radius={.041} color={reveal<.08?orange:cream} rough={.26}/>
    <mesh position={[0,0,.045]}>
      <planeGeometry args={[1,cardH]}/>
      <meshBasicMaterial map={texture} toneMapped={false}/>
    </mesh>
    <group rotation={[0,PI,0]} position={[0,0,-.047]} scale={.59}><Play color={orange}/></group>
  </group>;
}

export function Studio({t,timing:q,textures}:{t:number;timing:Timing;textures:THREE.Texture[]|null}) {
  const opening=ease(t,0,q.past+.35);
  const second=ease(t,q.turn-.42,q.turn+.45);
  const bloom=pop(t,q.into+.04,1.19);
  const third=ease(t,q.colours-.33,q.colours+.4);
  const fourth=ease(t,q.describe-.19,q.describe+.04);
  const descent=ease(t,q.describe+.24,q.ready+.1);
  const campaign=ease(t,q.life-.1,q.ready+.52);
  const closing=ease(t,q.make-.31,q.make+.41);
  const cta=ease(t,q.tryIt-.23,q.tryIt+.56);
  const distance=9.65-.75*opening+.77*second-.56*ease(t,q.brand,q.notice+.52)+.35*third-.51*ease(t,q.business,q.motion)+.74*fourth+.46*campaign-.96*closing+.52*cta;
  const pitch=.34+.045*opening+.085*second-.11*third-.064*ease(t,q.business,q.motion)+.54*fourth-.55*descent-.045*campaign+.084*closing+.014*Math.sin(t*.86);
  const yaw=-.25+.26*opening+.66*ease(t,q.turn-.16,q.colours-.13)-.72*third+.14*ease(t,q.message,q.motion)+.29*fourth-.29*descent-.315*ease(t,q.ready,q.make)+.255*closing+.175*ease(t,q.tryIt,27);
  const focus=.005+.045*second-.06*third-.07*campaign+.04*closing;
  const stageY=-.66-.15*opening-.09*second-.075*third-.115*campaign+.1*closing-.075*cta+.037*Math.sin(t*2.05);
  const stageScale=1.025+.045*opening-.14*second+.026*third-.12*fourth+.165*descent-.072*campaign+.095*closing;
  const tilt=-.075+.095*opening-.14*pulse(t,q.scroll,q.past+.23,q.turn+.15)+.035*second-.05*third;
  const ringLift=ease(t,q.colours-.16,q.colours+.53);
  const expand=pulse(t,q.message-.18,q.message+.55,q.business+.85);
  const transition=ease(t,q.motion+.12,q.describe-.21);
  const display=(1-fourth);
  const tile=pop(t,q.message-.04,.78)*display;
  const cubeIn=pop(t,q.scroll+.04,.88);
  const compress=pulse(t,q.idea-.04,q.into,q.into+.22);
  const cubeTransition=ease(t,q.into+.02,q.brand+.23);
  const cubeWeight=(cubeIn*(1-cubeTransition)+closing)*.96;
  const cubeY=mix(stageY+.46,.14+.055*Math.sin(t*2.3),cubeIn)+.21*pulse(t,q.turn-.5,q.idea,q.brand)+.015*closing;
  const showRings=clamp(bloom*display+closing);
  const launch=pulse(t,q.big-.12,q.launch+.14,q.make+.1);
  const spin=t*.28+.42*opening+.65*second;
  return <>
    <Camera yaw={yaw} pitch={pitch} distance={distance} focus={focus}/>
    <hemisphereLight args={['#FFF9EF','#E5C6A3',1.48]}/>
    <directionalLight position={[-4.8,6.2,4.2]} intensity={2.15} color="#FFF6E7"/>
    <directionalLight position={[4.5,2.8,-3.6]} intensity={2.15} color="#FFF4DD"/>
    <directionalLight position={[-1,.4,-4]} intensity={.64} color="#C9DDFF"/>
    <pointLight position={[-2.65+Math.sin(t*.67)*.65,2.65,2.1]} intensity={8} distance={9} decay={2} color="#FFFFFF"/>
    <pointLight position={[3.2,.8,1.6]} intensity={3.5} distance={7} decay={2} color="#FFE5D2"/>
    <Shadow position={[.13,-1.69,.01]} w={4.65} d={3.65} alpha={.23}/>
    <Shadow position={[.04,-1.68,.03]} w={3.22} d={2.55} alpha={.23+.025*Math.sin(t*2.05)}/>
    <group position={[0,stageY,0]} scale={stageScale} rotation={[tilt,spin,.012*Math.sin(t*1.6)]}>
      <Disc r={1.115} h={.19} bevel={.072} y={-.237} color={teal} rough={.27}/>
      <Disc r={1.23} h={.108} bevel={.042} y={-.154} color="#D9461E"/>
      <Disc r={1.354} h={.41} bevel={.125} y={.02} color={orange} rough={.215}/>
      <Ring r={1.235} tube={.018} color="#FF9463" position={[0,.221,0]}/>
      <Ring r={1.124} tube={.016} color="#C94521" position={[0,.225,0]}/>
      <Disc r={1.084} h={.083} bevel={.035} y={.237} color={bright} rough={.32}/>
      <Ring r={.928} tube={.008} color="#FFB087" position={[0,.278,0]}/>
      <group rotation={[0,-spin*.57,0]}>
        {[0,1,2].map(i=><group key={i} rotation={[0,i*.137,0]}><Box size={[.068,.034,.012]} radius={.005} color={i===0?cream:'#FFAB81'} position={[0,.002,1.354]}/></group>)}
      </group>
      <group scale={1-ease(t,q.scroll+.05,q.past+.36)} position={[0,.285,0]} rotation={[-PI/2,0,-spin+yaw]}>
        <group scale={1.33}><Play color={cream}/></group>
      </group>
      <Shadow position={[0,.285,0]} w={1.64} d={1.42} alpha={.23*clamp(cubeIn+closing)}/>
      {showRings>.001 && <group scale={showRings}>
        <group position={[0,.33+.054*ringLift*display,0]}>
          <Disc r={.92} h={.14} bevel={.055} y={0} color="#DD4B20"/>
          <Disc r={.91} h={.15} bevel={.06} y={.093} color={orange}/>
          <Ring r={.852} tube={.015} color="#FFA47A" position={[0,.165,0]}/>
        </group>
        <group position={[0,.535+.13*expand,0]} rotation={[.055*Math.sin(t*2),0,.035]}>
          <Disc r={.73} h={.093} bevel={.036} y={0} color={teal}/>
          <Disc r={.67} h={.048} bevel={.02} y={.059} color={cream}/>
        </group>
      </group>}
      {fourth>.01 && closing<.999 && <group scale={fourth*(1-closing)}>
        <Ring r={.89} tube={.067} color={teal} position={[0,.355+.25*launch,0]}/>
        <Ring r={.692} tube={.021} color={blue} position={[0,.32+.2*launch,0]}/>
        <Disc r={.62} h={.09} bevel={.036} y={.326} color={orange}/>
      </group>}
    </group>
    {cubeWeight>.001 && <group position={[0,cubeY-.03*cta,0]} scale={[1+.05*compress,1-.065*compress,1+.05*compress]}>
      <Cube t={t} scale={cubeWeight} turn={-.46+.23*Math.sin(t*.81)+PI/2*ease(t,q.idea,q.brand)-1.57*closing+.15*cta}/>
    </group>}
    {bloom>.001 && display>.001 && <group scale={bloom*display}>
      <group position={[0,.055+.055*Math.sin(t*1.66),0]} rotation={[.47-.36*third+.105*Math.sin(t*1.28),-.27+.47*third+1.57*ease(t,q.motion-.2,q.describe-.34),-.35+.49*third]} scale={1+transition*1.65}>
        <Ring r={.972} tube={.085} color={teal} rotation={[0,0,0]}/>
        <group rotation={[0,0,t*.91]}><Ball position={[.974,0,0]} r={.111} color={blue}/></group>
      </group>
      <group position={[0,-.25+.1*expand,0]} rotation={[.12*(1-third),t*.25,.14*Math.sin(t*1.55)]}>
        <Ring r={1.115} tube={.042} color={blue} position={[0,.05+.12*expand,0]}/>
        <Ring r={1.18} tube={.038} color={orange} position={[0,-.085-.11*expand,0]}/>
      </group>
      {tile<.999 && <group position={[0,.135+.06*Math.sin(t*2.5),0]} scale={Math.max(.001,1-clamp(tile))} rotation={[.22,t*.7,-.59]}>
        <mesh><capsuleGeometry args={[.235,.68,12,36]}/><meshStandardMaterial color={cream} roughness={.185} metalness={.035}/></mesh>
        <Ring r={.236} tube={.019} color={orange} position={[0,.08,0]}/>
        <Ring r={.233} tube={.011} color={teal} position={[0,.141,0]}/>
      </group>}
      {tile>.001 && <group position={[0,-.34+tile*.57+.042*Math.sin(2.5*t),0]}><Product t={t} weight={tile}/></group>}
    </group>}
    {closing>.001 && <group position={[0,.037+.035*Math.sin(t*1.42),0]} scale={closing} rotation={[.24+.085*Math.sin(t*.92),-.27+.13*Math.sin(t*.55),-.23]}>
      <Ring r={.926} tube={.061} color={teal} rotation={[0,0,0]}/>
      <group rotation={[0,0,t*.42]}><Ball position={[.925,0,0]} r={.085} color={blue}/></group>
      <group rotation={[0,0,t*.42+PI]}><Ball position={[.925,0,0]} r={.048} color={orange}/></group>
    </group>}
    {t>q.notice-.05 && t<q.colours+.25 && Array.from({length:6},(_,i)=>{
      const p=pop(t,q.notice+i*.022,.68), end=ease(t,q.notice+.54,q.colours+.2);
      const a=i*PI/3+.16+t*.18;
      const r=.25+p*1.09-.37*end;
      return <Ball key={i} position={[Math.cos(a)*r,.14+Math.sin(a)*r*.79,Math.sin(a*2)*.34]} r={.046*clamp(p)*(1-end)} color={i%2?blue:orange}/>;
    })}
    {t>=q.describe-.07 && t<q.make+.18 && textures && <group rotation={[0,yaw*.81,0]}>
      {textures.map((texture,i)=><Portrait key={i} texture={texture} index={i} t={t} timing={q}/>)}
      {Array.from({length:4},(_,i)=>{
        const a=i*PI/2+.35;
        const strength=pulse(t,q.life-.15,q.life+.24,q.ready+.41);
        return strength>.001?<Ball key={i} position={[1.39*Math.sin(a),.04+.71*Math.cos(a),.31]} r={strength*.048} color={blue}/>:null;
      })}
    </group>}
  </>;
}
