const { app, BrowserWindow, session, systemPreferences, shell } = require('electron');
const path = require('path');

let mainWindow = null;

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
      contextIsolation: true
    }
  });

  // Load your app's www/index.html
  mainWindow.loadFile(path.join(__dirname, '..', 'www', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// 1. Request Microphone & Camera permissions explicitly on macOS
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

app.whenReady().then(async () => {
  // 2. Allow Camera, Microphone, and Notifications inside Electron (Windows & macOS)
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const allowed = ['media', 'notifications'];
    callback(allowed.includes(permission));
  });

  // Also approve permission checks for media/notifications
  if (session.defaultSession.setPermissionCheckHandler) {
    session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
      const allowed = ['media', 'notifications'];
      return allowed.includes(permission);
    });
  }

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

  createWindow();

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
