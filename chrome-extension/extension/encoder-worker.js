import {GIFEncoder,quantize,applyPalette} from './vendor/gifenc.esm.js';
let encoder, frames=0;
self.onmessage=event=> {
  const data=event.data;
  try {
    if (data.type==='INIT') { encoder=GIFEncoder(); frames=0; self.postMessage({type:'ACK'}); }
    if (data.type==='FRAME') {
      const pixels=new Uint8Array(data.pixels), palette=quantize(pixels,256);
      const indexed=applyPalette(pixels,palette);
      encoder.writeFrame(indexed,data.width,data.height,{palette,delay:data.delay,repeat:0});
      frames++; self.postMessage({type:'ACK',frames,bytes:encoder.bytesView().byteLength});
    }
    if (data.type==='FINISH') {
      encoder.finish(); const bytes=encoder.bytes();
      self.postMessage({type:'RESULT',bytes:bytes.buffer},[bytes.buffer]); encoder=null;
    }
  } catch(error) { self.postMessage({type:'ERROR',error:error.message}); }
};
