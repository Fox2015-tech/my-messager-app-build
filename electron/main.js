const { app, BrowserWindow, session, systemPreferences, shell, ipcMain } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');

let mainWindow = null;
let autoInstallWhenReady = false;

function sendUpdateStatus(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('updater:status', payload);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 420,
    minHeight: 600,
    title: 'Duet Messenger',
    backgroundColor: '#060913',
    icon: path.join(__dirname, '..', 'www', 'assets', 'icon.jpg'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'www', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Helper to replace or add response headers case-insensitively
function upsertHeader(headers, name, value) {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      delete headers[key];
    }
  }
  headers[name] = Array.isArray(value) ? value : [value];
}

// Request Microphone & Camera permissions explicitly on macOS
async function requestMacMediaPermissions() {
  if (process.platform !== 'darwin') return;

  try {
    const micStatus = systemPreferences.getMediaAccessStatus('microphone');
    if (micStatus !== 'granted') {
      await systemPreferences.askForMediaAccess('microphone');
    }

    const camStatus = systemPreferences.getMediaAccessStatus('camera');
    if (camStatus !== 'granted') {
      await systemPreferences.askForMediaAccess('camera');
    }
  } catch (err) {
    console.warn('Could not request macOS media permissions:', err);
  }
}

// Configure electron-updater (download only when user clicks the Update button)
function setupAutoUpdater() {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    sendUpdateStatus({ state: 'checking' });
  });

  autoUpdater.on('update-available', (info) => {
    sendUpdateStatus({
      state: 'available',
      version: info.version
    });
  });

  autoUpdater.on('update-not-available', () => {
    sendUpdateStatus({ state: 'up-to-date' });
  });

  autoUpdater.on('download-progress', (progress) => {
    sendUpdateStatus({
      state: 'downloading',
      percent: Math.round(progress.percent || 0)
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    sendUpdateStatus({
      state: 'downloaded',
      version: info.version
    });

    // If the user already pressed "Update & Restart", close -> install -> relaunch right away
    if (autoInstallWhenReady) {
      autoInstallWhenReady = false;
      setImmediate(() => {
        autoUpdater.quitAndInstall(true, true);
      });
    }
  });

  autoUpdater.on('error', (err) => {
    autoInstallWhenReady = false;
    sendUpdateStatus({
      state: 'error',
      message: err?.message || 'Update check failed'
    });
  });

  // IPC handlers called from the UI
  ipcMain.handle('updater:get-version', () => app.getVersion());

  ipcMain.handle('updater:check', async () => {
    if (!app.isPackaged) {
      sendUpdateStatus({ state: 'up-to-date' });
      return { ok: false, reason: 'dev' };
    }
    try {
      await autoUpdater.checkForUpdates();
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: err?.message };
    }
  });

  ipcMain.handle('updater:download-and-install', async () => {
    autoInstallWhenReady = true;
    try {
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch (err) {
      autoInstallWhenReady = false;
      sendUpdateStatus({ state: 'error', message: err?.message || 'Download failed' });
      return { ok: false, reason: err?.message };
    }
  });

  ipcMain.handle('updater:quit-and-install', () => {
    autoUpdater.quitAndInstall(true, true);
  });
}

app.whenReady().then(async () => {
  // 1. Allow Camera, Microphone, and Notifications inside Electron (Windows & macOS)
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const allowed = ['media', 'notifications'];
    callback(allowed.includes(permission));
  });

  if (session.defaultSession.setPermissionCheckHandler) {
    session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
      const allowed = ['media', 'notifications'];
      return allowed.includes(permission);
    });
  }

  // 2. Patch CORS headers for Litterbox & tmpfiles.org uploads/downloads inside Electron
  session.defaultSession.webRequest.onHeadersReceived(
    {
      urls: [
        'https://litterbox.catbox.moe/*',
        'https://*.catbox.moe/*',
        'https://tmpfiles.org/*'
      ]
    },
    (details, callback) => {
      const responseHeaders = { ...(details.responseHeaders || {}) };
      upsertHeader(responseHeaders, 'Access-Control-Allow-Origin', '*');
      upsertHeader(responseHeaders, 'Access-Control-Allow-Headers', '*');
      upsertHeader(responseHeaders, 'Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

      if (details.method === 'OPTIONS') {
        callback({ responseHeaders, statusLine: 'HTTP/1.1 200 OK' });
        return;
      }

      callback({ responseHeaders });
    }
  );

  // Ask macOS up front so the system popup appears cleanly
  await requestMacMediaPermissions();

  // 3. Handle external links / fallback file downloads in the default browser
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('http://') || url.startsWith('https://')) {
        shell.openExternal(url);
      }
      return { action: 'deny' };
    });
  });

  // 4. Log in-app file downloads finishing
  session.defaultSession.on('will-download', (_event, item) => {
    item.once('done', (_e, state) => {
      console.log(`Download ${item.getFilename()} finished: ${state}`);
    });
  });

  setupAutoUpdater();
  createWindow();

  // Check for a new release shortly after the window opens
  if (app.isPackaged) {
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch(() => {});
    }, 3500);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
