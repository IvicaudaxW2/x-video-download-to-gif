const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),ext=path.join(root,'extension'),vendor=path.join(ext,'vendor');
fs.mkdirSync(vendor,{recursive:true});
fs.writeFileSync(path.join(ext,'capture-bundle.js'),fs.readFileSync(path.join(ext,'core.js'),'utf8')+'\n'+fs.readFileSync(path.join(ext,'capture-main.js'),'utf8'));
fs.copyFileSync(path.join(root,'node_modules/gifenc/dist/gifenc.esm.js'),path.join(vendor,'gifenc.esm.js'));
fs.copyFileSync(path.join(root,'node_modules/gifenc/dist/gifenc.esm.js.map'),path.join(vendor,'gifenc.esm.js.map'));
fs.copyFileSync(path.join(root,'node_modules/gifenc/LICENSE.md'),path.join(vendor,'gifenc-LICENSE.txt'));
fs.cpSync(path.join(root,'node_modules/gifenc/src'),path.join(vendor,'gifenc-source'),{recursive:true});
// Use the approved LoopPerch artwork. Only the four PNG sizes enter the extension.
const art=path.join(root,'artwork','round-bird');
fs.mkdirSync(path.join(ext,'icons'),{recursive:true});
for(const size of [16,32,48,128]){
  const name=size+'.png';
  const png=fs.readFileSync(path.join(art,name));
  if (png.toString('hex',0,8)!=='89504e470d0a1a0a' ||
      png.readUInt32BE(16)!==size || png.readUInt32BE(20)!==size) {
    throw new Error('Invalid LoopPerch icon: '+name);
  }
  fs.writeFileSync(path.join(ext,'icons',name),png);
}
console.log('Prepared local encoder, source/license and extension icons.');
