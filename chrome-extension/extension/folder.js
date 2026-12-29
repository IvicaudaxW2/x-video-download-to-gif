globalThis.LoopFolder = (() => {
  const readWrite = {mode:'readwrite'};
  const unavailable = () => lpText('folderUnavailable',lpText('chromeFolder'),lpText('askFolder'));
  class FolderStorageError extends Error {
    constructor() { super(unavailable()); }
  }

  async function access(mode, operation) {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('loopperch-files', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('settings');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('settings', mode);
        const store = tx.objectStore('settings');
        const request = operation(store);
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }

  // Old installations stored the handle under 'folder'. Offscreen documents
  // have no storage API, so the worker sends the selected key with each job.
  async function get(key, signal) {
    if (!key && chrome.storage?.local) key = (await chrome.storage.local.get('folderKey')).folderKey;
    signal?.throwIfAborted();
    return access('readonly', store => store.get(key || 'folder'));
  }
  const put = (handle, key='folder') => access('readwrite', store => store.put(handle, key));
  const drop = key => access('readwrite', store => store.delete(key));

  async function saveSettings(settings, selection) {
    // Only the single storage.local.set publishes the staged handle. A failed
    // write or a closed options tab leaves the previous selection active.
    await navigator.locks.request('loopperch-settings', async () => {
      if (!selection) return chrome.storage.local.set({settings});
      const folderKey = 'folder:' + crypto.randomUUID();
      try { await put(selection, folderKey); }
      catch { throw new FolderStorageError(); }
      try { await chrome.storage.local.set({settings, folderKey}); }
      catch (error) {
        await drop(folderKey).catch(() => {});
        throw error;
      }
      // Never discard handles still needed by an earlier queued download.
      // Cleanup cannot change the outcome of an already committed save.
      try {
        const {jobs=[]} = await chrome.storage.session.get('jobs');
        const keep = new Set([folderKey]);
        for (const job of jobs) {
          if (job.saveMode==='folder' && ['queued','fetching','encoding','saving'].includes(job.status))
            keep.add(job.folderKey || 'folder');
        }
        const keys = await access('readonly', store => store.getAllKeys());
        for (const key of keys)
          if ((key==='folder' || String(key).startsWith('folder:')) && !keep.has(key)) await drop(key);
      } catch { /* A later folder change can reclaim stale handles. */ }
    });
  }
  async function permitted(handle) {
    try { return !!handle && (await handle.queryPermission(readWrite)) === 'granted'; }
    catch { return false; }
  }

  async function choose() {
    const handle = await showDirectoryPicker({id:'loopperch-downloads', startIn:'downloads', ...readWrite});
    if (!(await permitted(handle))) throw new DOMException('Folder access denied', 'NotAllowedError');
    return handle;
  }

  async function write(handle, filename, blob, signal) {
    // The queue writes one item at a time. Keep existing files and choose an unused name.
    const dot = filename.lastIndexOf('.');
    let name = filename;
    for (let suffix = 1; ; suffix++) {
      try { await handle.getFileHandle(name); }
      catch (error) { if (error.name === 'NotFoundError') break; throw error; }
      name = `${filename.slice(0,dot)} (${suffix})${filename.slice(dot)}`;
    }
    signal.throwIfAborted();
    const file = await handle.getFileHandle(name, {create:true});
    const initial = await file.getFile();
    if (initial.size) throw new Error('File already exists');
    let writer;
    try {
      writer = await file.createWritable();
      signal.throwIfAborted();
      await writer.write(blob);
      signal.throwIfAborted();
      await writer.close();
    } catch (error) {
      await writer?.abort().catch(() => {});
      // Only remove this job's untouched placeholder. Never remove an existing
      // name, a substituted entry or a file filled by another writer.
      try {
        const entry = await handle.getFileHandle(name);
        const current = await entry.getFile();
        if (!current.size && current.lastModified===initial.lastModified && await entry.isSameEntry(file))
          await handle.removeEntry(name);
      } catch { /* Preserve the original cancellation or write error. */ }
      throw error;
    }
    return name;
  }

  return {get, put, choose, permitted, saveSettings, write, readWrite, unavailable, FolderStorageError};
})();
