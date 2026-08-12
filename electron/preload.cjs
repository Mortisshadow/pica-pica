const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("picaPica", Object.freeze({
  invoke: (method, args) => ipcRenderer.invoke("library:invoke", { method, args }),
  pickRoot: () => ipcRenderer.invoke("library:pick-root"),
  pickArtwork: (kind) => ipcRenderer.invoke("library:pick-artwork", { kind }),
  setFullscreen: (fullscreen) => ipcRenderer.invoke("window:fullscreen", fullscreen),
  openExternal: (url) => ipcRenderer.invoke("shell:open-external", url),
  assetUrl: (filePath) => `pica-asset://local/file?path=${encodeURIComponent(filePath)}`,
}));
