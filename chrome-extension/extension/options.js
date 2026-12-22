const t = lpText;
const $ = id => document.getElementById(id);
const form = $('settings-form');
let folder;
function toggleTarget(){
  const custom=$('target-preset').value==='custom';
  $('target-row').classList.toggle('hidden',!custom);
  $('target-kb').disabled=!custom;
}
$('target-preset').addEventListener('change',toggleTarget);

async function showFolder() {
  $('folder-controls').classList.toggle('hidden',$('save-mode').value !== 'folder');
  $('folder-name').textContent = folder?.name || t('noneFolder');
  $('restore-folder').classList.toggle('hidden',!folder || await LoopFolder.permitted(folder));
}

form.addEventListener('input', () => {
  $('saved').textContent = '';
  showFolder().catch(() => { $('saved').textContent = t('folderAccess'); });
});
$('choose-folder').addEventListener('click', async () => {
  try {
    folder = await LoopFolder.choose();
    $('saved').textContent = '';
    await showFolder();
  } catch (error) {
    if (error.name !== 'AbortError') $('saved').textContent = t('folderAccess');
  }
});
$('restore-folder').addEventListener('click', async () => {
  try {
    if (await folder?.requestPermission(LoopFolder.readWrite) !== 'granted') throw new Error();
    $('saved').textContent = '';
    await showFolder();
  } catch { $('saved').textContent = t('folderAccess'); }
});

(async () => {
  const {settings} = await chrome.storage.local.get('settings');
  const config = XGifCore.settings(settings);
  form.elements.format.value = config.format;
  $('width').value = config.width;
  $('fps').value = config.fps;
  $('keep-mp4').checked=config.keepMp4;
  $('target-preset').value=[0,1000,2000,5000].includes(config.targetKB)?String(config.targetKB):'custom';
  if(config.targetKB) $('target-kb').value=config.targetKB;
  toggleTarget();
  $('image-edge').value = config.imageEdge;
  $('source-mib').value = config.sourceMiB;
  $('save-mode').value = config.saveMode;
  folder = await LoopFolder.get();
  await showFolder();
})().catch(() => { $('saved').textContent = t('connection'); });

form.addEventListener('submit', async event => {
  event.preventDefault();
  const raw = {
    format:form.elements.format.value, width:$('width').valueAsNumber, fps:$('fps').value,
    imageEdge:$('image-edge').valueAsNumber, sourceMiB:$('source-mib').valueAsNumber,
    keepMp4:$('keep-mp4').checked,
    targetKB:$('target-preset').value==='custom'?$('target-kb').valueAsNumber:Number($('target-preset').value),
    saveMode:$('save-mode').value
  };
  const config = XGifCore.settings(raw);
  if (config.targetKB!==raw.targetKB || config.width !== raw.width || config.imageEdge !== raw.imageEdge || config.sourceMiB !== raw.sourceMiB) {
    $('saved').textContent = t('invalidSettings');
    return;
  }
  try {
    if (config.saveMode === 'folder' && !(await LoopFolder.permitted(folder))) {
      $('saved').textContent = t('folderAccess');
      return;
    }
    await chrome.storage.local.set({settings:config});
    $('saved').textContent = t('saved');
  } catch { $('saved').textContent = t('connection'); }
});
