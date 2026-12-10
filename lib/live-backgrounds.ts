// Animated nature backgrounds (drawn live with WebGL — no video files, nothing to download).
// The choice is kept per device in localStorage.
export type LiveScene = "off" | "aurora" | "milky";
export type LiveLevel = "subtle" | "lively";
export type LiveSetting = { scene: LiveScene; level: LiveLevel };

export const LIVE_SCENES: { key: LiveScene; name: string; swatch: [string, string, string] }[] = [
  { key: "off", name: "Off", swatch: ["#2a2d35", "#3a3e48", "#8b93a5"] },
  { key: "aurora", name: "Aurora lake", swatch: ["#060a1c", "#1ee8a0", "#b45cff"] },
  { key: "milky", name: "Milky Way and fireflies", swatch: ["#04040f", "#6c5ba8", "#ffdf6b"] },
];
export const LIVE_KEY = "av-live-bg";
export const LIVE_EVENT = "av-live-bg-change";
export const DEFAULT_LIVE: LiveSetting = { scene: "off", level: "subtle" };

export function readLive(): LiveSetting {
  try {
    const v = JSON.parse(localStorage.getItem(LIVE_KEY) ?? "null");
    if (v && ["off", "aurora", "milky"].includes(v.scene) && ["subtle", "lively"].includes(v.level)) return v;
  } catch {}
  return DEFAULT_LIVE;
}
export function saveLive(s: LiveSetting) {
  try { localStorage.setItem(LIVE_KEY, JSON.stringify(s)); } catch {}
  window.dispatchEvent(new CustomEvent(LIVE_EVENT, { detail: s }));
}

export const LIVE_FRAGMENT = `precision highp float;uniform vec2 R;uniform float T;uniform float S;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1.,0.)),f.x),mix(h(i+vec2(0.,1.)),h(i+vec2(1.,1.)),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*n(p);p*=2.03;a*=.5;}return v;}
float stars(vec2 p,float a){vec2 g=vec2(p.x*a,p.y)*110.;vec2 id=floor(g);vec2 f=fract(g)-.5-(vec2(h(id+1.3),h(id+7.1))-.5)*.6;float r=h(id);
 return step(.972,r)*smoothstep(.13,0.,length(f))*(.55+.45*sin(T*(1.5+r*4.)+r*40.));}
vec3 shoot(vec2 uv,float a,float per,float off){float k=floor((T+off)/per),tt=fract((T+off)/per);if(tt>.3)return vec3(0.);
 vec2 dir=normalize(vec2(.85,-.45));vec2 P=vec2(uv.x*a,uv.y);vec2 Sp=vec2((.1+.5*h(vec2(k,1.)))*a,.92)+dir*tt*1.6;vec2 q=P-Sp;
 float al=dot(q,-dir),pe=abs(dot(q,vec2(-dir.y,dir.x)));return vec3(1.)*smoothstep(.003,0.,pe)*step(0.,al)*smoothstep(.22,0.,al)*(1.-tt/.3);}
float mh(float x,float a,float hz){return hz+.03+.14*fbm(vec2(x*a*1.3,7.));}
vec3 aurora(vec2 uv,float a){float hz=.3;vec2 p=uv;bool refl=uv.y<hz;
 if(refl){p.y=2.*hz-uv.y;p.x+=.004*sin(uv.y*190.+T*2.);}
 vec3 col=mix(vec3(.01,.02,.06),vec3(.07,.04,.17),smoothstep(hz,1.,p.y));col+=stars(p,a);
 float X=p.x*a;
 for(int i=0;i<3;i++){float fi=float(i);float c=.6+fi*.09+.07*sin(X*1.3+T*.15+fi*2.)+.06*fbm(vec2(X*1.5+fi*3.,T*.08));
  float d=p.y-c;float body=smoothstep(-.015,.012,d)*exp(-max(d,0.)*(4.5+fi*2.));
  float rays=.4+.6*fbm(vec2(X*9.+T*.25+fi*5.,p.y*1.5));
  vec3 ac=mix(vec3(.1,1.,.55),vec3(.75,.3,1.),clamp(d*3.5+fi*.25,0.,1.));col+=ac*body*rays*(.6-fi*.13);}
 col+=shoot(p,a,6.,0.);
 if(!refl&&uv.y<mh(uv.x,a,hz))col=vec3(.015,.02,.04)+.02*fbm(uv*30.);
 if(refl){if(p.y<mh(p.x,a,hz))col=vec3(.01,.014,.03);col*=.5+.12*n(vec2(uv.x*a*40.,uv.y*300.+T*1.5));}
 return col;}
vec3 milky(vec2 uv,float a){vec3 col=mix(vec3(.01,.01,.035),vec3(.05,.06,.15),uv.y);
 vec2 P=vec2(uv.x*a,uv.y),c=vec2(.5*a,.62),dir=normalize(vec2(1.,.55));float d=dot(P-c,vec2(-dir.y,dir.x));
 float band=exp(-d*d*22.)*(.45+.8*fbm(P*4.+vec2(T*.01,0.)));col+=mix(vec3(.22,.18,.48),vec3(.7,.55,.75),fbm(P*9.+3.))*band*.6;
 col*=1.-.55*exp(-d*d*380.)*fbm(P*12.);col+=stars(uv,a)*1.2+stars(uv*1.7+.3,a)*.7;
 col+=shoot(uv,a,5.,2.);
 if(uv.y<.22+.08*fbm(vec2(uv.x*a*1.5,4.)))col=vec3(.02,.028,.05);
 if(uv.y<.12+.06*fbm(vec2(uv.x*a*3.,8.)))col=vec3(.008,.012,.02);
 for(int i=0;i<16;i++){float fi=float(i);vec2 fp=vec2(h(vec2(fi,1.))*a,.04+.16*h(vec2(fi,2.)));
  fp+=vec2(sin(T*.35+fi)*.09,sin(T*.7+fi*2.)*.04);col+=vec3(1.,.88,.38)*exp(-length(P-fp)*85.)*(.5+.5*sin(T*2.2+fi*3.));}
 return col;}
void main(){vec2 uv=gl_FragCoord.xy/R;float a=R.x/R.y;vec3 c=S<.5?aurora(uv,a):milky(uv,a);gl_FragColor=vec4(pow(c,vec3(.95)),1.);}`;
