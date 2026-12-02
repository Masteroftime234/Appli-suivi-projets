const { app, BrowserWindow, shell } = require('electron');
function create() {
  const w = new BrowserWindow({ width: 1280, height: 820, title: 'Suivi Projets IA', autoHideMenuBar: true, webPreferences: { webviewTag: true } });
  w.loadFile('index.html');
}
app.on('web-contents-created', (_, c) => {
  c.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
});
app.whenReady().then(() => {
  create();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) create(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
