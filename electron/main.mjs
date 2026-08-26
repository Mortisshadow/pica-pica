import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from "electron";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { closeSync, constants, createReadStream, existsSync, fstatSync, openSync, realpathSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
const allowedMethods = new Set([
  "get_bootstrap", "configure_library", "scan_library", "get_library", "get_game_clips",
  "get_external_player_availability", "open_external_playlist", "stop_external_player",
  "update_game_metadata", "get_provider_settings", "save_provider_api_key",
  "search_game_metadata", "apply_game_metadata", "set_custom_artwork",
]);
const longRunningMethods = new Set(["configure_library", "scan_library"]);

let mainWindow;
let sidecar;
let shuttingDown = false;
const pending = new Map();
const assetRoots = new Set();

protocol.registerSchemesAsPrivileged([
  { scheme: "pica-asset", privileges: { secure: true, standard: true, stream: true, supportFetchAPI: true } },
]);

function backendAppDataPath() {
  const dataRoot = process.env.XDG_DATA_HOME || path.join(app.getPath("home"), ".local", "share");
  return path.join(dataRoot, "app.picapica.desktop");
}

function addAssetRoot(candidate) {
  if (typeof candidate !== "string" || !path.isAbsolute(candidate) || !existsSync(candidate)) return;
  try { assetRoots.add(realpathSync(candidate)); } catch { /* unavailable roots remain inaccessible */ }
}

function learnAssetRoots(result) {
  if (!result || typeof result !== "object") return;
  addAssetRoot(result.cachePath);
  addAssetRoot(result.rootPath);
  learnAssetRoots(result.library);
}

function sidecarPath() {
  if (process.env.PICA_PICA_SIDECAR) return process.env.PICA_PICA_SIDECAR;
  if (!app.isPackaged) return path.join(moduleDirectory, "..", "src-tauri", "target", "debug", "pica-sidecar");
  return path.join(process.resourcesPath, "bin", "pica-sidecar");
}

function rejectPending(message) {
  for (const request of pending.values()) {
    clearTimeout(request.timer);
    request.reject(new Error(message));
  }
  pending.clear();
}

function startSidecar() {
  const binary = sidecarPath();
  if (!existsSync(binary)) throw new Error(`Library sidecar is missing: ${binary}`);
  const appData = backendAppDataPath();
  const resources = path.join(process.resourcesPath, "native-resources");
  addAssetRoot(appData);
  sidecar = spawn(binary, ["--app-data", appData, "--resources", resources], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  sidecar.stderr.resume();
  readline.createInterface({ input: sidecar.stdout }).on("line", (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const request = pending.get(message.id);
    if (!request) return;
    clearTimeout(request.timer);
    pending.delete(message.id);
    if (!message.ok) {
      request.reject(new Error(message.error?.message || "Library operation failed."));
      return;
    }
    learnAssetRoots(message.result);
    request.resolve(message.result);
  });
  sidecar.once("error", (error) => rejectPending(`Library sidecar failed: ${error.message}`));
  sidecar.once("exit", (code, signal) => {
    sidecar = undefined;
    if (!shuttingDown) rejectPending(`Library sidecar exited (${signal || code || "unknown"}).`);
  });
}

function invokeSidecar(method, args) {
  if (!allowedMethods.has(method)) return Promise.reject(new Error("Unsupported library method."));
  if (!sidecar?.stdin.writable) return Promise.reject(new Error("Library sidecar is unavailable."));
  const id = crypto.randomUUID();
  const timeout = longRunningMethods.has(method) ? 30 * 60_000 : 45_000;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("Library operation timed out."));
    }, timeout);
    pending.set(id, { resolve, reject, timer });
    sidecar.stdin.write(`${JSON.stringify({ id, method, args: args ?? null })}\n`, (error) => {
      if (!error) return;
      clearTimeout(timer);
      pending.delete(id);
      reject(error);
    });
  });
}

function isTrustedSender(event) {
  return Boolean(mainWindow && event.senderFrame === mainWindow.webContents.mainFrame);
}

function trustedHandler(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSender(event)) throw new Error("Untrusted IPC sender.");
    return handler(...args);
  });
}

function parseRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value || "");
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  let start;
  let end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return null;
  return { start, end: Math.min(end, size - 1) };
}

function mimeType(filePath) {
  return ({
    ".avi": "video/x-msvideo", ".jpeg": "image/jpeg", ".jpg": "image/jpeg", ".m4v": "video/x-m4v",
    ".mkv": "video/x-matroska", ".mov": "video/quicktime", ".mp4": "video/mp4", ".png": "image/png",
    ".webm": "video/webm", ".webp": "image/webp", ".wmv": "video/x-ms-wmv",
  })[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

async function serveAsset(request) {
  const url = new URL(request.url);
  if (url.hostname !== "local") return new Response("Not found", { status: 404 });
  const requested = url.searchParams.get("path");
  if (!requested || !path.isAbsolute(requested) || !existsSync(requested)) return new Response("Not found", { status: 404 });
  let descriptor;
  let target;
  let metadata;
  try {
    descriptor = openSync(requested, constants.O_RDONLY | constants.O_NOFOLLOW);
    target = realpathSync(`/proc/self/fd/${descriptor}`);
    metadata = fstatSync(descriptor);
  } catch {
    if (descriptor !== undefined) closeSync(descriptor);
    return new Response("Not found", { status: 404 });
  }
  const permitted = metadata.isFile()
    && [...assetRoots].some((root) => target === root || target.startsWith(`${root}${path.sep}`));
  if (!permitted) {
    closeSync(descriptor);
    return new Response("Not found", { status: 404 });
  }
  const rangeHeader = request.headers.get("range");
  const range = rangeHeader ? parseRange(rangeHeader, metadata.size) : null;
  if (rangeHeader && !range) {
    closeSync(descriptor);
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${metadata.size}` } });
  }
  const selected = range || { start: 0, end: Math.max(0, metadata.size - 1) };
  const headers = {
    "Accept-Ranges": "bytes",
    "Content-Length": String(metadata.size === 0 ? 0 : selected.end - selected.start + 1),
    "Content-Type": mimeType(target),
  };
  if (range) headers["Content-Range"] = `bytes ${range.start}-${range.end}/${metadata.size}`;
  if (metadata.size === 0) closeSync(descriptor);
  const body = metadata.size === 0
    ? null
    : Readable.toWeb(createReadStream(target, { ...selected, fd: descriptor, autoClose: true }));
  return new Response(body, { status: range ? 206 : 200, headers });
}

function registerIpc() {
  trustedHandler("library:invoke", ({ method, args } = {}) => {
    if (typeof method !== "string") throw new Error("Invalid library request.");
    let argumentSize;
    try { argumentSize = JSON.stringify(args ?? null).length; } catch { throw new Error("Invalid library arguments."); }
    if (argumentSize > 64 * 1024) throw new Error("Library arguments are too large.");
    return invokeSidecar(method, args);
  });
  trustedHandler("library:pick-root", async () => {
    const result = await dialog.showOpenDialog(mainWindow, { properties: ["openDirectory"] });
    return result.canceled ? null : result.filePaths[0];
  });
  trustedHandler("library:pick-artwork", async ({ kind } = {}) => {
    if (kind !== "hero" && kind !== "poster") throw new Error("Invalid artwork kind.");
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ["openFile"], filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "webp"] }],
    });
    return result.canceled ? null : result.filePaths[0];
  });
  trustedHandler("window:fullscreen", (fullscreen) => mainWindow.setFullScreen(fullscreen === true));
  trustedHandler("shell:open-external", async (value) => {
    if (typeof value !== "string" || value.length > 2048) throw new Error("Invalid external URL.");
    const target = new URL(value);
    if (target.protocol !== "https:" || target.username || target.password) throw new Error("Only secure HTTPS links can be opened.");
    await shell.openExternal(target.href);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380, height: 860, minWidth: 760, minHeight: 560, center: true,
    webPreferences: {
      preload: path.join(moduleDirectory, "preload.cjs"),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
    },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.session.setPermissionCheckHandler(() => false);
  mainWindow.webContents.session.setPermissionRequestHandler((webContents, permission, callback) => {
    void webContents;
    void permission;
    callback(false);
  });
  mainWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());
  mainWindow.webContents.on("will-navigate", (event, destination) => {
    const current = mainWindow.webContents.getURL();
    if (destination !== current) event.preventDefault();
  });
  const developmentUrl = process.env.PICA_PICA_DEV_SERVER_URL;
  if (developmentUrl) {
    const parsed = new URL(developmentUrl);
    if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1") throw new Error("Invalid development server URL.");
    void mainWindow.loadURL(parsed.href);
  } else {
    void mainWindow.loadFile(path.join(moduleDirectory, "..", "dist", "index.html"));
  }
}

app.whenReady().then(() => {
  protocol.handle("pica-asset", serveAsset);
  registerIpc();
  startSidecar();
  createWindow();
}).catch((error) => {
  dialog.showErrorBox("Pica Pica could not start", error instanceof Error ? error.message : String(error));
  app.quit();
});

app.on("before-quit", () => {
  shuttingDown = true;
  rejectPending("Pica Pica is closing.");
  sidecar?.stdin.end();
  const processToStop = sidecar;
  setTimeout(() => processToStop?.kill(), 3_000).unref();
});
app.on("window-all-closed", () => app.quit());
