const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),{execFileSync}=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),release=path.join(root,'release');
execFileSync(process.execPath,[path.join(__dirname,'prepare.cjs')],{cwd:root,stdio:'inherit'});
fs.mkdirSync(release,{recursive:true});
function files(directory){return fs.readdirSync(directory,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(directory,e.name)):[path.join(directory,e.name)]);}
function crc32(bytes){let c=-1;for(const byte of bytes){c^=byte;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^-1)>>>0;}
function zip(filename,base,paths){
  const chunks=[],central=[];let offset=0;
  const now=new Date(),time=(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1),date=((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
  for(const file of paths){
    const name=Buffer.from(path.relative(base,file).split(path.sep).join('/'),'utf8'),raw=fs.readFileSync(file),data=zlib.deflateRawSync(raw),crc=crc32(raw);
    const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(0x800,6);local.writeUInt16LE(8,8);local.writeUInt16LE(time,10);local.writeUInt16LE(date,12);local.writeUInt32LE(crc,14);local.writeUInt32LE(data.length,18);local.writeUInt32LE(raw.length,22);local.writeUInt16LE(name.length,26);
    const entry=Buffer.alloc(46);entry.writeUInt32LE(0x02014b50);entry.writeUInt16LE(20,4);entry.writeUInt16LE(20,6);entry.writeUInt16LE(0x800,8);entry.writeUInt16LE(8,10);entry.writeUInt16LE(time,12);entry.writeUInt16LE(date,14);entry.writeUInt32LE(crc,16);entry.writeUInt32LE(data.length,20);entry.writeUInt32LE(raw.length,24);entry.writeUInt16LE(name.length,28);entry.writeUInt32LE(offset,42);
    chunks.push(local,name,data);central.push(entry,name);offset+=local.length+name.length+data.length;
  }
  const directory=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(paths.length,8);end.writeUInt16LE(paths.length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
  fs.writeFileSync(filename,Buffer.concat([...chunks,directory,end]));console.log(filename);
}
const ext=path.join(root,'extension');
const manifest=JSON.parse(fs.readFileSync(path.join(ext,'manifest.json'),'utf8'));
for(const file of [manifest.background.service_worker,manifest.action.default_popup,manifest.options_page,...manifest.content_scripts.flatMap(s=>[...(s.js||[]),...(s.css||[])])])if(!fs.existsSync(path.join(ext,file)))throw new Error(`Missing manifest resource: ${file}`);
const extensionFiles=files(ext);
const appZip='loopperch-chrome.zip', sourceZip='loopperch-chrome-source.zip';
zip(path.join(release,appZip),ext,extensionFiles);
const source=[...extensionFiles,...['README.md','LICENSE','DESIGN.txt','.gitignore','package.json','package-lock.json'].map(p=>path.join(root,p)),...files(path.join(root,'scripts')),...files(path.join(root,'tests')),...files(path.join(root,'artwork'))];
zip(path.join(release,sourceZip),root,source);
const hashes=[appZip,sourceZip].map(name=>`${crypto.createHash('sha256').update(fs.readFileSync(path.join(release,name))).digest('hex')}  ${name}`).join('\n')+'\n';
fs.writeFileSync(path.join(release,'loopperch-SHA256SUMS.txt'),hashes);
