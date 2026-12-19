const {test}=require('node:test'),assert=require('node:assert/strict');
const Core=require('../extension/core.js');
const postId='1234567890123456789';
function fixture(types=['animated_gif','animated_gif','animated_gif','animated_gif']){
  return {data:{tweetResult:{result:{__typename:'Tweet',rest_id:postId,core:{user_results:{result:{legacy:{screen_name:'example'}}}},legacy:{full_text:'Four animations',extended_entities:{media:types.map((type,i)=>({type,id_str:`media${i}`,original_info:{width:320,height:240},media_url_https:`https://pbs.twimg.com/${type==='video'?'ext_tw_video_thumb':'tweet_video_thumb'}/example${i}.jpg`,video_info:{duration_millis:2000,variants:[{content_type:'video/mp4',bitrate:128000,url:`https://video.twimg.com/${type==='video'?'ext_tw_video':'tweet_video'}/example${i}.mp4`},{content_type:'application/x-mpegURL',url:'https://video.twimg.com/example.m3u8'}]}}))}}}}}};
}
test('recognizes X/i/status, profile status and Twitter links',()=>{
  assert.equal(Core.postId(`https://x.com/i/status/${postId}`),postId);
  assert.equal(Core.postId(`https://twitter.com/example/status/${postId}/video/4`),postId);
  for(const url of [`https://x.com.evil.test/example/status/${postId}`,`http://x.com/i/status/${postId}`,'not-a-url'])assert.equal(Core.postId(url),null);
});
test('keeps all four GIFs and their post order',()=>{
  const posts=Core.collectPosts(fixture());assert.equal(posts.length,1);assert.equal(posts[0].items.length,4);
  assert.deepEqual(posts[0].items.map(m=>m.index),[1,2,3,4]);assert.equal(posts[0].author,'example');
});
test('ordinary videos stay eligible for conversion',()=>{assert.equal(Core.collectPosts(fixture(['video']))[0].items[0].type,'video');});
test('rejects private-network media and injected filename paths',()=>{
  for(const url of ['http://video.twimg.com/a.mp4','https://evil.test/a.mp4','https://video.twimg.com.evil.test/a.mp4','https://user:pass@video.twimg.com/a.mp4','file:///a.mp4','https://127.0.0.1/a.mp4'])assert.equal(Core.mediaURL(url),null);
  const post=Core.cleanPost({id:postId,author:'../../evil',items:[{url:'https://video.twimg.com/a.mp4'}]});assert.equal(post.author,'evil');
});
test('respects explicit download-disabled media',()=>{
  const data=fixture();data.data.tweetResult.result.legacy.extended_entities.media[1].allow_download=false;
  assert.deepEqual(Core.collectPosts(data)[0].items.map(m=>m.index),[1,3,4]);
});
test('never mistakes thumbnails or HLS for downloadable MP4',()=>{assert.equal(Core.mediaURL('https://pbs.twimg.com/a.jpg'),null);assert.equal(Core.mediaURL('https://video.twimg.com/a.m3u8'),null);});
test('default output is GIF; MP4 is a stored setting',()=>{assert.equal(Core.settings().format,'gif');assert.equal(Core.settings({format:'mp4'}).format,'mp4');assert.equal(Core.settings({fps:999,width:999}).fps,12);});
test('clips never silently truncate long videos',()=>{
  assert.throws(()=>Core.clipPlan(45,0,null,Core.DEFAULTS),/30 seconds/);
  assert.deepEqual(Core.clipPlan(45,4,10,Core.DEFAULTS),{start:4,end:10,frames:72});
  assert.throws(()=>Core.clipPlan(5,4,7,Core.DEFAULTS),/start and end/);
  assert.throws(()=>Core.clipPlan(5,4,2,Core.DEFAULTS),/start and end/);
});
test('does not upscale and bounds original-size memory use',()=>{assert.deepEqual(Core.outputSize(320,240,480),[320,240]);assert.deepEqual(Core.outputSize(1920,1080,480),[480,270]);assert.deepEqual(Core.outputSize(3840,2160,0),[1280,720]);});
test('has no raw Cookie permission and no remote executable resources',()=>{
  const manifest=require('../extension/manifest.json');assert.equal(manifest.manifest_version,3);assert.ok(!manifest.permissions.includes('cookies'));assert.ok(!manifest.host_permissions.includes('<all_urls>'));
  for(const script of manifest.content_scripts.flatMap(s=>s.js))assert.ok(!script.startsWith('http'));
});
module.exports={fixture,postId};

test('right-click matches the selected medium and does not guess on multi-media posts',()=>{
  const post=Core.collectPosts(fixture())[0];
  assert.equal(Core.selectContextItem(post,{poster:post.items[2].poster+'?name=small'}).index,3);
  assert.equal(Core.selectContextItem(post,{index:4}).index,4);
  assert.equal(Core.selectContextItem(post,{mediaUrl:post.items[1].url+'?tag=1',index:4}).index,2);
  assert.equal(Core.selectContextItem(post,{}),null);
  const partial = {...post,items:[post.items[2]]};
  assert.equal(Core.selectContextItem(partial,{}).index,3);
  assert.equal(Core.selectContextItem(partial,{poster:post.items[1].poster},true),null);
  assert.equal(Core.selectContextItem(partial,{},true),null);
});

test('mixed posts preserve order, image identity, and default file types',()=>{
  const data=fixture(['photo','video','animated_gif']);
  data.data.tweetResult.result.legacy.extended_entities.media[0].media_url_https='https://pbs.twimg.com/media/photo-id.png';
  const [post]=Core.collectPosts(data);
  assert.deepEqual(post.items.map(Core.naturalFormat),['image','mp4','gif']);
  assert.equal(Core.selectContextItem(post,{photo:'https://pbs.twimg.com/media/photo-id?format=png&name=small'}).index,1);
  assert.match(Core.filename(post,post.items[0],'image'),/_1\.png$/);
  assert.equal(Core.selectContextItem(post,{index:1,type:'video'}),null);
});
test('photo requests use original size and exclude avatars, posters, and foreign hosts',()=>{
  assert.equal(Core.photoURL('https://pbs.twimg.com/media/photo-id.jpeg:small'),'https://pbs.twimg.com/media/photo-id?format=jpg&name=orig');
  assert.equal(Core.photoURL('https://pbs.twimg.com/media/photo-id?format=webp&name=small'),'https://pbs.twimg.com/media/photo-id?format=webp&name=orig');
  for(const url of ['https://pbs.twimg.com/profile_images/example.jpg','https://pbs.twimg.com/tweet_video_thumb/example.jpg','https://pbs.twimg.com/media/bad.svg','https://evil.test/media/photo-id.png'])assert.equal(Core.photoURL(url),'');
  assert.equal(Core.imageExtension('image/png; charset=binary'),'png');
  assert.equal(Core.imageExtension('text/html'),'');
});

test('download settings migrate, clamp invalid sizing, and preserve image proportions',()=>{
  assert.deepEqual(Core.settings({width:720,fps:15,format:'mp4'}),{format:'mp4',width:720,fps:15,imageEdge:0,sourceMiB:80,saveMode:'downloads',maxSeconds:30});
  assert.equal(Core.settings({width:333,imageEdge:1024,sourceMiB:150,saveMode:'folder'}).width,333);
  assert.equal(Core.settings({sourceMiB:999}).sourceMiB,80);
  assert.equal(Core.settings({imageEdge:100}).imageEdge,0);
  assert.deepEqual(Core.imageSize(640,360,320),[320,180]);
  assert.deepEqual(Core.imageSize(100,200,500),[100,200]);
});

test('an empty feed array or malformed variant cannot hide valid media',()=>{
  const data=fixture(['video','video','video']);
  const node=data.data.tweetResult.result;
  node.media_entities2=[];
  const media=node.legacy.extended_entities.media;
  media[0].video_info.variants={};
  media[1].video_info.variants.unshift(null);
  media[2].is_downloadable=false;
  const [post]=Core.collectPosts(data);
  assert.deepEqual(post.items.map(v=>v.index),[2]);
  assert.ok(post.downloadDisabled);
});
test('match poster to the correct video by id across renditions',()=>{
  const post=Core.cleanPost({id:postId,items:['123','456'].map(id=>({
    type:'video',id:'7_'+id,url:'https://video.twimg.com/ext_tw_video/'+id+'/pu/vid/hd.mp4'
  }))});
  assert.equal(Core.selectContextItem(post,{poster:'https://pbs.twimg.com/ext_tw_video_thumb/456/pu/img/poster.jpg'},true).index,2);
  assert.equal(Core.selectContextItem(post,{poster:'https://pbs.twimg.com/ext_tw_video_thumb/789/pu/img/poster.jpg'},true),null);
});
test('Chrome locales have matching keys and replacement parameters',()=>{
  const en=require('../extension/_locales/en/messages.json');
  for(const locale of ['zh_CN','zh_TW']){
    const localized=require(`../extension/_locales/${locale}/messages.json`);
    assert.deepEqual(Object.keys(localized),Object.keys(en));
    for(const key of Object.keys(en)) assert.deepEqual(localized[key].message.match(/\$\d+/g),en[key].message.match(/\$\d+/g),`${locale}.${key}`);
    assert.match(localized.downloadingGif.message,/正在下[载載] GIF/);
  }
});
