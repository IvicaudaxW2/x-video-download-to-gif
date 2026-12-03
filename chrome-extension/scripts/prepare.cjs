const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const root=path.resolve(__dirname,'..'),ext=path.join(root,'extension'),vendor=path.join(ext,'vendor');
fs.mkdirSync(vendor,{recursive:true});
fs.writeFileSync(path.join(ext,'capture-bundle.js'),fs.readFileSync(path.join(ext,'core.js'),'utf8')+'\n'+fs.readFileSync(path.join(ext,'capture-main.js'),'utf8'));
fs.copyFileSync(path.join(root,'node_modules/gifenc/dist/gifenc.esm.js'),path.join(vendor,'gifenc.esm.js'));
fs.copyFileSync(path.join(root,'node_modules/gifenc/dist/gifenc.esm.js.map'),path.join(vendor,'gifenc.esm.js.map'));
fs.copyFileSync(path.join(root,'node_modules/gifenc/LICENSE.md'),path.join(vendor,'gifenc-LICENSE.txt'));
fs.cpSync(path.join(root,'node_modules/gifenc/src'),path.join(vendor,'gifenc-source'),{recursive:true});
function crc32(bytes){let c=-1;for(const byte of bytes){c^=byte;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^-1)>>>0;}
function chunk(type,body){const t=Buffer.from(type),size=Buffer.alloc(4),crc=Buffer.alloc(4);size.writeUInt32BE(body.length);crc.writeUInt32BE(crc32(Buffer.concat([t,body])));return Buffer.concat([size,t,body,crc]);}
fs.mkdirSync(path.join(ext,'icons'),{recursive:true});
const silhouette = [
  [[.15,.53],[.26,.55],[.33,.51],[.40,.42]],
  [[.40,.42],[.48,.29],[.58,.24],[.67,.32]],
  [[.67,.32],[.70,.35],[.71,.39],[.74,.41]],
  [[.74,.41],[.78,.43],[.83,.45],[.86,.47]],
  [[.86,.47],[.81,.49],[.76,.51],[.71,.52]],
  [[.71,.52],[.65,.69],[.49,.76],[.32,.73]],
  [[.32,.73],[.24,.72],[.18,.69],[.14,.65]],
  [[.14,.65],[.22,.65],[.27,.63],[.31,.59]],
  [[.31,.59],[.24,.60],[.18,.57],[.15,.53]],
];
const smallFold = [
  [[.33,.64],[.42,.59],[.50,.49],[.59,.41]],
  [[.59,.41],[.62,.40],[.63,.42],[.61,.45]],
  [[.61,.45],[.56,.58],[.44,.66],[.33,.64]],
];
function sampleCurve([a,b,c,d]) {
  return Array.from({length:17},(_,i)=>{
    const t=i/16, s=1-t;
    return a.map((value,axis)=>s**3*value+3*s*s*t*b[axis]+3*s*t*t*c[axis]+t**3*d[axis]);
  });
}
const birdPoints=silhouette.flatMap(sampleCurve),foldPoints=smallFold.flatMap(sampleCurve);
const gifLetters = [
  [[7,0],[1.2,0],[0,1.2],[0,8.8],[1.2,10],[6.2,10],[7.4,8.8],[7.4,4.2],[3.7,4.2],[3.7,6.1],[5.4,6.1],[5.4,8],[2.2,8],[2.2,2],[7,2]],
  [[9.7,0],[12,0],[12,10],[9.7,10]],
  [[14.5,0],[21.2,0],[21.2,2],[16.8,2],[16.8,4.2],[20.7,4.2],[20.7,6.2],[16.8,6.2],[16.8,10],[14.5,10]],
];
function inside(x,y,points) {
  let hit=false;
  for(let i=0,j=points.length-1;i<points.length;j=i++){
    const [a,b]=points[i], [c,d]=points[j];
    if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)hit=!hit;
  }
  return hit;
}
function colorAt(x,y,size) {
  const radius=.225;
  const dx=Math.max(0,Math.abs(x-.5)-(.5-radius)),dy=Math.max(0,Math.abs(y-.5)-(.5-radius));
  if(dx*dx+dy*dy>radius**2)return [0,0,0,0];
  const cutout = size===16 ? inside(x,y,foldPoints)
    : gifLetters.some(letter=>inside((x-.361)*76,(y-.485)*74,letter));
  return inside(x,y,birdPoints)&&!cutout?[255,232,101,255]:[30,101,245,255];
}
for(const size of [16,32,48,128]){
  // Leave Chrome Web Store's 16 px padding in the 128 px icon.
  const padding=size===128?16:0.5, tileSize=size-2*padding;
  const rgba=Buffer.alloc((size*4+1)*size);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const i=y*(size*4+1)+1+x*4;
    let covered=0, red=0, green=0, blue=0;
    for(let sy=0;sy<4;sy++)for(let sx=0;sx<4;sx++){
      const nx=(x+(sx+.5)/4-padding)/tileSize, ny=(y+(sy+.5)/4-padding)/tileSize;
      if(nx<0||nx>=1||ny<0||ny>=1)continue;
      const [r,g,b,a]=colorAt(nx,ny,size);
      if(a){covered++;red+=r;green+=g;blue+=b;}
    }
    if(covered){rgba[i]=Math.round(red/covered);rgba[i+1]=Math.round(green/covered);rgba[i+2]=Math.round(blue/covered);rgba[i+3]=Math.round(covered*255/16);}
  }
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(size);ihdr.writeUInt32BE(size,4);ihdr[8]=8;ihdr[9]=6;
  fs.writeFileSync(path.join(ext,'icons',`${size}.png`),Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(rgba)),chunk('IEND',Buffer.alloc(0))]));
}
console.log('Prepared local encoder, source/license and extension icons.');
