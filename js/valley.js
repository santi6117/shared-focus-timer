// The seasonal Oxford valley, animated only while its wallpaper is visible.
import './vendor/suncalc.js';
const canvas = document.querySelector('.wp-hills');
const c = canvas.getContext('2d');
const pinned = parseFloat(new URLSearchParams(location.search).get('sky'));
const still = matchMedia('(prefers-reduced-motion: reduce)');
const palettes = {
  Dawn:['#939cb5','#ffd6bd','#c1acaa','#afaaa1','#858e83','#657c70','#4a655b','#344e46'],
  'Golden hour':['#99babb','#ffdc9b','#c5b995','#b6ad83','#9b9c72','#819064','#617a52','#405f47'],
  Dusk:['#686e92','#ffc4a5','#c29fa2','#ac979d','#8a8890','#6c7c79','#526c62','#354f4c'],
  Night:['#192740','#79849a','#656f84','#545f76','#49586c','#394b5c','#304553','#213741']
};
let W,H,seed,base,start,frame,cloudTimer;
let clouds,visibleSky;
const cloudEpoch=performance.now();
function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
function rect(x,y,w,h,color){c.fillStyle=color;c.fillRect(x,y,w,h)}
function oval(x,y,rx,ry,color){c.fillStyle=color;c.beginPath();c.ellipse(x,y,rx,ry,0,0,Math.PI*2);c.fill()}
function ridge(i,x){
  const u=x/W;
  if(i===4){
    // Ease the meadow folds in beyond the left-hand railway cutting.
    const distance=u/.32;
    const shoulder=(1-Math.cos(Math.PI*Math.min(1,distance)))/2;
    const meadow=Math.max(0,u-.32);
    const folds=.014*(1-Math.cos(meadow*19))-.011*(1-Math.cos(meadow*11));
    return H*(.655+.116*shoulder+folds);
  }
  return H*(.47+i*.077+.043*Math.sin(u*6+i*1.9)+.017*Math.sin(u*13+i));
}
function yRail(){return H*.694}
function setScale(){c.setTransform(canvas.width/W,0,0,canvas.height/H,0,0)}
function blend(a,b,t){
  const channels=[1,3,5].map(i=>{
    const first=parseInt(a.slice(i,i+2),16), last=parseInt(b.slice(i,i+2),16);
    return Math.round(first+(last-first)*t).toString(16).padStart(2,'0');
  });
  return '#'+channels.join('');
}
function trainScale(){return Math.max(3,Math.min(W/140,10))}
function landscape(){
  seed=200;W=innerWidth;H=innerHeight;
  canvas.width=W*Math.min(devicePixelRatio,2);canvas.height=H*Math.min(devicePixelRatio,2);setScale();
  const now = new Date();
  const date = now;
  if (Number.isFinite(pinned)) date.setUTCHours(0, Math.round(pinned*60), 0, 0);
  const site = [51.752, -1.258];
  const sun = SunCalc.getPosition(date, ...site);
  const moon = SunCalc.getMoonPosition(date, ...site);
  const elevation = sun.altitude * 180 / Math.PI;
  const twilight = sun.azimuth < 0 ? palettes.Dawn : palettes.Dusk;
  const stops = [[-10, palettes.Night], [-2, twilight], [7, palettes['Golden hour']],
    [25, ['#82adc2','#e9dfb9','#b5b9ab','#a1ad98','#91a080','#80936e','#627e5d','#455f51']]];
  const upper = stops.findIndex(([angle]) => elevation < angle);
  let p = stops[stops.length-1][1];
  if (upper === 0) p = stops[0][1];
  if (upper > 0) {
    const [low, colors] = stops[upper-1], [high, next] = stops[upper];
    p = colors.map((color,i) => blend(color,next[i],(elevation-low)/(high-low)));
  }
  const sky=c.createLinearGradient(0,0,0,H*.68);sky.addColorStop(0,p[0]);sky.addColorStop(1,p[1]);rect(0,0,W,H,sky);
  c.globalAlpha = Math.min(1, Math.max(0, (-3-elevation)/8));
  for(let i=0;i<90;i++)oval(random()*W,random()*H*.44,.7,.7,'#e6dbc7');
  c.globalAlpha = 1;
  // South-facing panorama. Terrain naturally masks bodies near the horizon.
  for (const [body,isMoon] of [[sun,false],[moon,true]]) {
    if (body.altitude < -.015) continue;
    const x=W*(.5+body.azimuth/(Math.PI*1.65)), y=H*(.51-body.altitude*.42);
    const r=Math.min(W,H)*(isMoon?.014:.021);
    if (isMoon) {
      const phase=SunCalc.getMoonIllumination(date);
      c.save();c.translate(x,y);c.rotate(phase.angle-moon.parallacticAngle);
      c.globalAlpha=elevation>0?.5:.96;
      c.beginPath();
      for(let i=0;i<=48;i++){const a=Math.PI*i/48;c.lineTo(r*Math.sin(a),-r*Math.cos(a))}
      for(let i=48;i>=0;i--){const a=Math.PI*i/48;c.lineTo(r*(1-2*phase.fraction)*Math.sin(a),-r*Math.cos(a))}
      c.fillStyle='#f3ecd9';c.fill();c.restore();
    } else {
      const halo=c.createRadialGradient(x,y,r,x,y,r*7);halo.addColorStop(0,'#ffe4af66');halo.addColorStop(1,'#ffe4af00');rect(0,0,W,H,halo);
      oval(x,y,r,r,'#fff0c8');
    }
  }
  clouds=Array.from({length:140},()=>({
    x:random()*W, y:random()*H*.42+H*.05,
    width:4+random()*W*.09, height:1+random()*2
  }));
  visibleSky=new Path2D();
  visibleSky.moveTo(0,0);
  for(let x=0;x<=W+4;x+=4)visibleSky.lineTo(x,ridge(0,x));
  visibleSky.lineTo(W,0);
  visibleSky.closePath();
  for(let i=0;i<6;i++){
    c.beginPath();c.moveTo(0,H);
    for(let x=0;x<=W+4;x+=4)c.lineTo(x,ridge(i,x));
    c.lineTo(W,H);c.fillStyle=p[i+2];c.fill();
    // Broken contour strokes follow the pasture and suggest rows of cut hay.
    for(let j=0;j<W*.7;j++){
      let x=random()*W,offset=random()*H*.15,y=ridge(i,x)+offset,len=random()*18+2;
      c.strokeStyle=j%3?'#fff0b91b':'#25332f19';c.beginPath();c.moveTo(x,y);c.lineTo(x+len,ridge(i,x+len)+offset);c.stroke();
    }
    if(i===2){
      let x=0;
      while(x<W){x+=random()*42+3;let y=ridge(i,x),s=random()*5+2;oval(x,y-s*.55,s,s*1.3,p[4])}
    }
    if(i===3){
      const y=yRail(),span=Math.max(24,W*.037);
      c.fillStyle=p[7];
      for(let x=0;x<W;x+=span){
        c.beginPath();c.moveTo(x,y);c.lineTo(x+span,y);c.lineTo(x+span,y+H*.24);c.lineTo(x+span*.86,y+H*.24);c.lineTo(x+span*.86,y+span*.67);c.bezierCurveTo(x+span*.86,y+span*.12,x+span*.12,y+span*.12,x+span*.12,y+span*.67);c.lineTo(x+span*.12,y+H*.24);c.lineTo(x,y+H*.24);c.fill()
      }
      rect(0,y,W,2,'#c4ad96');
    }
    if(i===4){
      // Two loose groups sit inside the field.
      for(const [u,depth,size] of [[.646,.017,.69],[.676,.020,.83],[.698,.014,.66],[.714,.034,.96],[.744,.035,.78],[.771,.043,.67],[.802,.014,.71],[.823,.022,.84],[.846,.033,.94],[.873,.024,.72]]){
        const x=W*u,y=ridge(i,x)+H*depth,s=Math.min(W/74,16)*size;
        const shade=Math.max(0, Math.min(1, -elevation/12));
        const wall=blend('#e4cfad',p[5],shade*.58);
        const roof=blend(p[7],size>.8?'#956955':'#747782',.53);
        c.save();c.translate(x,y);c.scale(size>.8?1.12:.94,size<.73?1.18:1);c.translate(-x,-y);
        oval(x+s*.9,y,s*1.8,s*.25,blend(p[6],p[7],.37));
        rect(x,y-s*.7,s*1.8,s*.74,wall);
        rect(x+s*1.28,y-s*1.28,s*.18,s*.55,roof);
        c.beginPath();c.moveTo(x-s*.12,y-s*.64);c.lineTo(x+s*.35,y-s*1.17);
        c.lineTo(x+s*1.59,y-s*1.12);c.lineTo(x+s*1.99,y-s*.67);c.fillStyle=roof;c.fill();
        rect(x+s*.32,y-s*.5,s*.21,s*.26,elevation<4?'#ebc992':p[5]);
        if(size>.8)rect(x+s, y-s*.5,s*.23,s*.26,elevation<4?'#f3d7a5':p[5]);
        c.restore();
      }

    }
  }
  base=document.createElement('canvas');base.width=canvas.width;base.height=canvas.height;base.getContext('2d').drawImage(canvas,0,0);
  draw(performance.now());
}
function draw(now){
  cancelAnimationFrame(frame);setScale();c.drawImage(base,0,0,W,H);
  clearTimeout(cloudTimer);
  const elapsed=still.matches ? 0 : (now-cloudEpoch)/1000;
  c.save();
  c.clip(visibleSky);
  for(const cloud of clouds){
    const travel=W+2*cloud.width;
    const speed=.45+cloud.y/H;
    const x=(cloud.x+cloud.width+elapsed*speed)%travel-cloud.width;
    oval(x,cloud.y,cloud.width,cloud.height,'#ffe6cc0d');
  }
  c.restore();
  const t=still.matches?.45:(now-start)/21000;
  if(t<=1){
    const s=trainScale(),x=(W*.94+s*12)*t+W*.06-s*12,y=yRail();
    // Clip to the skyward side of the same ridge that covers the viaduct.
    c.save();c.beginPath();c.moveTo(0,0);
    for(let edge=0;edge<=W+4;edge+=4)c.lineTo(edge,ridge(4,edge));
    c.lineTo(W,0);c.closePath();c.clip();
    for(let j=0;j<3;j++){
      rect(x+j*s*4,y-s*1.2,s*3.8,s,'#413f45');rect(x+j*s*4,y-s*1.3,s*3.8,s*.18,'#a88b78');
      for(let k=0;k<4;k++)rect(x+(j*4+k*.8+.32)*s,y-s,s*.43,s*.45,'#ffdc96')
    }
    c.restore();
    if(!still.matches)frame=requestAnimationFrame(draw)
  } else if(!still.matches){
    cloudTimer=setTimeout(()=>draw(performance.now()),250);
  }
}
function depart(){start=performance.now();draw(start)}
let minuteTimer,trainTimer,active=false;
export function syncValley(){
  const visible=document.querySelector('#backgroundLayer').dataset.bg==='hills' && !document.hidden;
  if(active===visible)return;
  active=visible;
  if(active){
    start=performance.now()-8000;
    landscape();
    minuteTimer=setInterval(landscape,60000);
    trainTimer=setInterval(depart,180000);
    window.addEventListener('resize',landscape);
    still.addEventListener('change',landscape);
  }else{
    clearInterval(minuteTimer);
    clearInterval(trainTimer);
    clearTimeout(cloudTimer);
    cancelAnimationFrame(frame);
    window.removeEventListener('resize',landscape);
    still.removeEventListener('change',landscape);
  }
}
