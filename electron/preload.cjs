const { contextBridge, ipcRenderer } = require("electron");

async function invoke(channel, ...args) {
  try {
    return await ipcRenderer.invoke(channel, ...args);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new Error(message.replace(/^Error invoking remote method '[^']+': Error: /, ""), { cause });
  }
}

contextBridge.exposeInMainWorld("picaPica", Object.freeze({
  invoke: (method, args) => invoke("library:invoke", { method, args }),
  pickRoot: () => invoke("library:pick-root"),
  pickArtwork: (kind) => invoke("library:pick-artwork", { kind }),
  setFullscreen: (fullscreen) => invoke("window:fullscreen", fullscreen),
  openExternal: (url) => invoke("shell:open-external", url),
  assetUrl: (filePath) => `pica-asset://local/file?path=${encodeURIComponent(filePath)}`,
}));
