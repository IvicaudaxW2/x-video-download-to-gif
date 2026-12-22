globalThis.LoopFolder = (() => {
  const readWrite = {mode:'readwrite'};

  async function access(mode, handle) {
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
        const request = mode === 'readonly' ? store.get('folder') : store.put(handle, 'folder');
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }

  const get = () => access('readonly');
  const put = handle => access('readwrite', handle);
  const permitted = async handle => !!handle && (await handle.queryPermission(readWrite)) === 'granted';

  async function choose() {
    const handle = await showDirectoryPicker({id:'loopperch-downloads', startIn:'downloads', ...readWrite});
    if (!(await permitted(handle))) throw new DOMException('Folder access denied', 'NotAllowedError');
    await put(handle);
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
    const writer = await file.createWritable();
    try {
      await writer.write(blob);
      signal.throwIfAborted();
      await writer.close();
    } catch (error) { await writer.abort().catch(() => {}); throw error; }
    return name;
  }

  return {get, put, choose, permitted, write, readWrite};
})();
