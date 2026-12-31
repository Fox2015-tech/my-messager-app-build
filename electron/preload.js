const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopNotify', {
  isDesktop: true,
  show: (sender, message) => ipcRenderer.send('show-xbox-toast', { sender, message }),
  focusMain: () => ipcRenderer.send('focus-main-window'),
  onRenderToast: (callback) => ipcRenderer.on('render-toast', (_event, data) => callback(data))
});
