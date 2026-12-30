export type Input = {durationInFrames?:number; words?:unknown; scenes?:unknown; references?:unknown; narrationFile?:string};
export const clamp = (v:number) => Math.max(0,Math.min(1,v));
export const ease = (t:number,a:number,b:number) => {const x=clamp((t-a)/(b-a));return x*x*(3-2*x);};
export const mix = (a:number,b:number,x:number) => a+(b-a)*x;
export const pulse = (t:number,a:number,b:number,c:number) => ease(t,a,b)*(1-ease(t,b,c));
export const pop = (t:number,start:number,duration:number) => {
  const x=clamp((t-start)/duration);
  return 1-Math.pow(1-x,3)*Math.cos(x*5.1);
};
export const getTiming = (words:unknown) => {
  const list = Array.isArray(words)?words:[];
  const at = (i:number,fallback:number) => {
    const value=list[i];
    return value && typeof value==='object' && typeof value.start==='number' && Number.isFinite(value.start) ? value.start : fallback;
  };
  return {stop:at(0,.03),offer:at(4,1.05),scroll:at(6,1.65),past:at(7,2.17),turn:at(8,3.19),one:at(9,3.25),idea:at(10,3.59),into:at(11,3.87),brand:at(13,4.49),video:at(14,4.89),notice:at(17,5.73),colours:at(18,6.81),message:at(20,7.55),business:at(22,8.57),motion:at(25,10.01),describe:at(26,11.05),weave:at(28,12.13),life:at(32,13.41),ready:at(33,14.17),ads:at(35,14.61),socials:at(36,15.15),next:at(39,16.37),big:at(40,16.61),launch:at(41,16.85),make:at(42,17.71),move:at(45,18.39),tryIt:at(46,19.25),free:at(48,19.53),url:at(50,20.15),end:21.91};
};
export type Timing = ReturnType<typeof getTiming>;
