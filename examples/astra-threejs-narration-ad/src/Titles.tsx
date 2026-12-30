import React from 'react';
import {AbsoluteFill, Img} from 'remotion';
import {clamp,ease,mix,pop,type Timing} from './timing';

const ink='#153C35', orange='#F56935';
const family='Arial, Helvetica, sans-serif';
const glyphs:Record<string,number>={A:.722,B:.722,C:.722,D:.722,E:.667,F:.611,G:.778,H:.722,I:.278,J:.556,K:.722,L:.611,M:.833,N:.722,O:.778,P:.667,Q:.778,R:.722,S:.667,T:.611,U:.722,V:.667,W:.944,X:.667,Y:.667,Z:.611,' ':.278,'.':.278,',':.278};

function Line({text,y,size,width,color=ink,enter=1,exit=0,center=510,accent=false}:{text:string;y:number;size:number;width:number;color?:string;enter?:number;exit?:number;center?:number;accent?:boolean}) {
  const tracking=-.058;
  const estimate=Array.from(text).reduce((sum,c)=>sum+(glyphs[c]??.7)+tracking,0)*size;
  const scaleX=Math.min(1.07,width/estimate);
  const punctuation=accent && /[.,]$/.test(text);
  return <div style={{position:'absolute',left:center-440,top:y,width:880,height:size*1.09,overflow:'hidden',display:'flex',justifyContent:'center',alignItems:'flex-start'}}>
    <div style={{flexShrink:0,whiteSpace:'nowrap',fontFamily:family,fontSize:size,fontWeight:900,letterSpacing:`${tracking}em`,lineHeight:1.02,color,WebkitTextStroke:`${Math.max(1,size*.016)}px ${color}`,transformOrigin:'center center',transform:`translateY(${(1-enter)*112-exit*115}%) scaleX(${scaleX})`,opacity:clamp(enter*3)*(1-exit*exit),paddingRight:size*.055}}>
      {punctuation?text.slice(0,-1):text}{punctuation?<span style={{color:orange,WebkitTextStrokeColor:orange}}>{text.slice(-1)}</span>:null}
    </div>
  </div>;
}

function Logo({src,y,w,progress}:{src:string;y:number;w:number;progress:number}) {
  return <Img src={src} style={{position:'absolute',left:510-w/2,top:y,width:w,height:'auto',opacity:clamp(progress*2),transform:`translateY(${(1-progress)*25}px) scale(${.88+.12*progress})`,transformOrigin:'center'}}/>;
}

function Lockup({t,q,logo}:{t:number;q:Timing;logo:string}) {
  const appear=pop(t,q.tryIt-.105,.46);
  const url=ease(t,q.free+.19,q.url+.03);
  const text=ease(t,q.tryIt-.055,q.free+.12);
  return <>
    <Logo src={logo} y={154} w={202} progress={appear}/>
    <div style={{position:'absolute',top:369,left:105,width:810,height:174,borderRadius:87,background:orange,transform:`scale(${.77+.23*appear})`,opacity:clamp(appear*3),overflow:'hidden',display:'flex',justifyContent:'center',alignItems:'center'}}>
      <div style={{fontFamily:family,fontWeight:900,fontSize:118,letterSpacing:'-.062em',lineHeight:1,color:ink,whiteSpace:'nowrap',WebkitTextStroke:`2px ${ink}`,paddingRight:7,transform:`translateY(${105*(1-text)}%) scaleX(.965)`}}>TRY IT FREE</div>
    </div>
    <div style={{position:'absolute',left:80,top:570,width:860,height:97,overflow:'hidden',textAlign:'center'}}>
      <div style={{fontFamily:family,fontWeight:700,fontSize:72,letterSpacing:'-.055em',lineHeight:1.12,color:ink,transform:`translateY(${(1-url)*105}%)`,opacity:url}}>weavemotion.xyz</div>
    </div>
  </>;
}

export function Titles({t,timing:q,logo}:{t:number;timing:Timing;logo:string}) {
  const enter=(at:number,span=.28)=>ease(t,at,at+span);
  const leave=(at:number,span=.23)=>ease(t,at,at+span);
  const firstOut=leave(q.past+.35,.44);
  const ideaOut=leave(q.brand-.25,.24);
  const brandOut=leave(q.colours-.25,.25);
  const firstScale=mix(.94,1,pop(t,0,.37));
  return <AbsoluteFill style={{pointerEvents:'none',fontFamily:family,color:ink}}>
    {t<q.turn && <div style={{position:'absolute',inset:0,transformOrigin:'510px 386px',transform:`scale(${firstScale})`}}>
      <Line text="STOP" y={176} size={289} width={815} enter={1} exit={firstOut}/>
      <Line text="THE SCROLL" y={449} size={138} width={830} color={orange} enter={.95+.05*enter(q.stop,.22)} exit={leave(q.past+.45,.4)}/>
    </div>}
    {t>q.turn-.25 && t<q.brand+.04 && <>
      <Line text="ONE" y={200} size={198} width={615} enter={enter(q.turn-.19,.31)} exit={ideaOut}/>
      <Line text="IDEA" y={378} size={215} width={650} color={orange} enter={enter(q.idea-.19,.3)} exit={leave(q.brand-.18,.21)}/>
    </>}
    {t>q.brand-.16 && t<q.colours && <>
      <Line text="YOUR BRAND" y={240} size={136} width={821} enter={enter(q.brand-.15,.32)} exit={brandOut}/>
      <Line text="IN MOTION" y={375} size={157} width={823} color={orange} enter={enter(q.video-.21,.32)} exit={leave(q.colours-.2,.2)}/>
    </>}
    {t>q.colours-.13 && t<q.message+.02 && <>
      <Line text="YOUR" y={205} size={177} width={580} enter={enter(q.colours-.12,.21)} exit={leave(q.message-.19,.19)}/>
      <Line text="COLOURS." y={368} size={162} width={824} accent enter={enter(q.colours-.04,.23)} exit={leave(q.message-.13,.15)}/>
    </>}
    {t>q.message-.1 && t<q.business+.02 && <>
      <Line text="YOUR" y={205} size={177} width={580} enter={enter(q.message-.095,.19)} exit={leave(q.business-.19,.19)}/>
      <Line text="MESSAGE." y={368} size={159} width={828} accent enter={enter(q.message+.005,.22)} exit={leave(q.business-.13,.15)}/>
    </>}
    {t>q.business-.14 && t<q.describe && <>
      <Line text="YOUR BUSINESS," y={248} size={113} width={834} enter={enter(q.business-.13,.31)} exit={leave(q.describe-.4,.3)}/>
      <Line text="CENTRE STAGE." y={369} size={118} width={834} color={orange} enter={enter(q.business+.15,.37)} exit={leave(q.describe-.34,.25)}/>
    </>}
    {t>q.describe-.15 && t<q.weave+.05 && <>
      <Line text="DESCRIBE IT." y={298} size={139} width={826} accent enter={enter(q.describe-.025,.27)} exit={leave(q.weave-.21,.23)}/>
      <div style={{position:'absolute',left:115,top:474,width:790,height:10,borderRadius:12,background:orange,transformOrigin:'left center',transform:`scaleX(${enter(q.describe+.1,.37)*(1-leave(q.weave-.27,.22))})`}}/>
    </>}
    {t>q.weave-.2 && t<q.ready+.03 && <>
      <div style={{opacity:1-leave(q.ready-.25,.23)}}><Logo src={logo} w={164} y={158} progress={pop(t,q.weave-.16,.39)}/></div>
      <Line text="WEAVEMOTION" y={329} size={118} width={815} enter={enter(q.weave-.13,.29)} exit={leave(q.ready-.23,.23)}/>
      <Line text="BRINGS IT TO LIFE." y={457} size={94} width={815} color={orange} enter={enter(q.weave+.25,.38)} exit={leave(q.ready-.17,.2)}/>
    </>}
    {t>q.ready-.15 && t<q.socials+.03 && <Line text="ADS." y={258} size={249} width={709} accent enter={enter(q.ready-.105,.32)} exit={leave(q.socials-.22,.22)}/>}
    {t>q.socials-.13 && t<q.next+.04 && <Line text="SOCIALS." y={290} size={184} width={826} accent enter={enter(q.socials-.11,.29)} exit={leave(q.next-.3,.26)}/>}
    {t>q.next-.27 && t<q.make+.02 && <>
      <Line text="YOUR NEXT" y={220} size={145} width={818} enter={enter(q.next-.25,.28)} exit={leave(q.make-.26,.24)}/>
      <Line text="BIG LAUNCH." y={364} size={136} width={824} color={orange} enter={enter(q.big-.12,.28)} exit={leave(q.make-.18,.18)}/>
    </>}
    {t>q.make-.14 && t<q.tryIt+.01 && <>
      <Line text="MAKE YOUR" y={219} size={147} width={824} enter={enter(q.make-.13,.33)} exit={leave(q.tryIt-.25,.22)}/>
      <Line text="NEXT MOVE." y={371} size={148} width={825} color={orange} enter={enter(q.move-.34,.35)} exit={leave(q.tryIt-.19,.19)}/>
    </>}
    {t>=q.tryIt-.105 && <Lockup t={t} q={q} logo={logo}/>}
  </AbsoluteFill>;
}
