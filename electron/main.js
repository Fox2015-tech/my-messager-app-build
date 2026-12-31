const { app, BrowserWindow, session } = require('electron');
const path = require('path');

function createWindow() {
  const win = new BrowserWindow({
    width: 460,
    height: 760,
    minWidth: 360,
    minHeight: 560,
    icon: path.join(__dirname, '../www/assets/icon.jpg'),
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  // Automatically allow mic & camera for WebRTC voice/video calls
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'media' || permission === 'notifications') {
      return callback(true);
    }
    callback(false);
  });

  win.loadFile(path.join(__dirname, '../www/index.html'));
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
