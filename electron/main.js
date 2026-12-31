const { app, BrowserWindow, session, ipcMain, screen } = require('electron');
const path = require('path');

let mainWin = null;
let toastWin = null;
let toastTimer = null;

function createMainWindow() {
  mainWin = new BrowserWindow({
    width: 460,
    height: 760,
    minWidth: 360,
    minHeight: 560,
    icon: path.join(__dirname, '../www/assets/icon.jpg'),
    autoHideMenuBar: true,
    backgroundColor: '#0b0f19',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  // Auto-allow camera, mic, and notifications for WebRTC calls
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'media' || permission === 'notifications') {
      return callback(true);
    }
    callback(false);
  });

  mainWin.loadFile(path.join(__dirname, '../www/index.html'));

  mainWin.on('closed', () => {
    mainWin = null;
  });
}

function showDesktopXboxToast(sender, message) {
  const display = screen.getPrimaryDisplay();
  const { width: screenW, height: screenH } = display.workArea;
  const toastW = 360;
  const toastH = 88;
  const x = Math.round((screenW - toastW) / 2);
  const y = screenH - toastH - 28; // Bottom-center like Xbox on PC

  if (!toastWin || toastWin.isDestroyed()) {
    toastWin = new BrowserWindow({
      width: toastW,
      height: toastH,
      x,
      y,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      focusable: false,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        nodeIntegration: false,
        contextIsolation: true
      }
    });

    toastWin.setAlwaysOnTop(true, 'screen-saver');
    toastWin.loadFile(path.join(__dirname, 'toast.html'));

    toastWin.once('ready-to-show', () => {
      toastWin.webContents.send('render-toast', { sender, message });
      toastWin.showInactive();
    });
  } else {
    toastWin.setBounds({ x, y, width: toastW, height: toastH });
    toastWin.webContents.send('render-toast', { sender, message });
    toastWin.showInactive();
  }

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (toastWin && !toastWin.isDestroyed()) {
      toastWin.hide();
    }
  }, 4300);
}

ipcMain.on('show-xbox-toast', (_event, payload) => {
  const sender = payload?.sender || 'Friend';
  const message = payload?.message || '';
  showDesktopXboxToast(sender, message);
});

ipcMain.on('focus-main-window', () => {
  if (toastWin && !toastWin.isDestroyed()) toastWin.hide();
  if (!mainWin || mainWin.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
});

app.whenReady().then(() => {
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
