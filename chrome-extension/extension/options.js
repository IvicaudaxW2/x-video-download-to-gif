const t = lpText;
const $ = id => document.getElementById(id);
const form = $('settings-form');
const fields = $('settings-fields');
const statusText = $('saved');
let folder, folderChanged=false;
let pendingFolder = null;

function toggleTarget(){
  const custom=$('target-preset').value==='custom';
  $('target-row').classList.toggle('hidden',!custom);
  $('target-kb').disabled=!custom;
}
$('target-preset').addEventListener('change',toggleTarget);

function showLocation() {
  $('folder-controls').classList.toggle('hidden', $('save-mode').value !== 'folder');
}
function showFolderName() {
  $('folder-name').textContent = folder?.name || t('noneFolder');
}
form.addEventListener('input', () => { statusText.textContent = ''; });
$('save-mode').addEventListener('change', showLocation);

function changeFolder(operation) {
  if (fields.disabled || pendingFolder) return;
  statusText.textContent = '';
  $('folder-name').textContent = t('readingFolder');
  const controls = [$('save-mode'), $('choose-folder'), $('restore-folder')];
  for (const control of controls) control.disabled = true;

  // Invoke the picker in the click handler to keep the browser's user activation.
  // A concurrent Save waits for this exact choice, then commits the handle with the other settings.
  pendingFolder = operation().then(handle => {
    folder = handle;
    if (operation === LoopFolder.choose) folderChanged=true;
    $('restore-folder').classList.add('hidden');
    return true;
  }).catch(error => {
    if (error.name !== 'AbortError') statusText.textContent = t('folderAccess');
    else if (fields.disabled) statusText.textContent = t('saveCancelled');
    return false;
  }).finally(() => {
    showFolderName();
    for (const control of controls) control.disabled = false;
    pendingFolder = null;
  });
}
$('choose-folder').addEventListener('click', () => changeFolder(LoopFolder.choose));
$('restore-folder').addEventListener('click', () => changeFolder(async () => {
  if (await folder?.requestPermission(LoopFolder.readWrite) !== 'granted') throw new Error();
  return folder;
}));

async function loadSettings() {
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
  showLocation();
  try {
    folder = await LoopFolder.get();
    $('restore-folder').classList.toggle('hidden', !folder || await LoopFolder.permitted(folder));
  } catch {
    statusText.textContent = t('folderAccess');
  }
  showFolderName();
  fields.disabled = false;
}
loadSettings().catch(() => { statusText.textContent = t('connection'); });

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (fields.disabled) return;
  const raw = {
    format:form.elements.format.value, width:$('width').valueAsNumber, fps:$('fps').value,
    imageEdge:$('image-edge').valueAsNumber, sourceMiB:$('source-mib').valueAsNumber,
    keepMp4:$('keep-mp4').checked,
    targetKB:$('target-preset').value==='custom'?$('target-kb').valueAsNumber:Number($('target-preset').value),
    saveMode:$('save-mode').value
  };
  const config = XGifCore.settings(raw);
  if (config.targetKB!==raw.targetKB || config.width !== raw.width || config.imageEdge !== raw.imageEdge || config.sourceMiB !== raw.sourceMiB) {
    statusText.textContent = t('invalidSettings');
    return;
  }
  fields.disabled = true;
  statusText.textContent = t('savingSettings');
  try {
    if (pendingFolder && !(await pendingFolder)) return;
    if (config.saveMode === 'folder' && !(await LoopFolder.permitted(folder))) {
      $('restore-folder').classList.toggle('hidden', !folder);
      statusText.textContent = t('folderAccess');
      return;
    }
    const selection = config.saveMode==='folder' && folderChanged ? folder : null;
    await LoopFolder.saveSettings(config, selection);
    if (selection) folderChanged=false;
    statusText.textContent = t('saved');
  } catch (error) {
    statusText.textContent = error.message===t('folderAccess') ? t('folderAccess') : t('settingsNotSaved');
  } finally {
    fields.disabled = false;
  }
});
