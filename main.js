// The laptop app: one window, and the hub that keeps the boards and talks to the phone.
import { app, BrowserWindow, Menu, Tray, clipboard, dialog, ipcMain, nativeImage, net, protocol, screen, session, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Hub, inside } from './hub.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), UI = path.join(HERE, 'ui'), ICON = path.join(HERE, process.platform === 'win32' ? 'whiteboard.ico' : 'ui/icon.png');
app.setName('Whiteboard');
app.setPath('userData', process.env.WHITEBOARD_DATA || path.join(app.getPath('appData'), 'whiteboard'));
app.setAppUserModelId('The5Seas.Whiteboard');
protocol.registerSchemesAsPrivileged([{ scheme: 'board', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (!app.requestSingleInstanceLock()) app.exit();

let win = null, tray = null, leaving = false, hub = null;
const send = (name, data) => { if (win && !win.isDestroyed()) win.webContents.send('event', name, data); };
const status = () => { const names = [...hub.phones].map(p => p.name); return { linked: names.length > 0, names }; };

const calls = {
  site: () => hub.settings.site, list: () => hub.list(), load: id => hub.load(String(id)), add: ops => { hub.add(ops); }, status,
  info: () => ({ obs: hub.obs, tray: !!hub.settings.tray, paired: !!hub.settings.paired }),
  pairing: on => { hub.pairing = !!on; return on ? hub.invite() : null; },
  forget: () => hub.forgetPhones(), copy: t => clipboard.writeText(String(t)),
  tray: on => { hub.settings.tray = !!on; hub.saveSettings(); trayOn(!!on); },
  save: async (name, data) => {
    const ext = path.extname(name).slice(1), dir = hub.settings.saveTo && fs.existsSync(hub.settings.saveTo) ? hub.settings.saveTo : app.getPath('downloads');
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(dir, path.basename(name)), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (r.canceled) return false; await fs.promises.writeFile(r.filePath, data); hub.settings.saveTo = path.dirname(r.filePath); hub.saveSettings(); return true;
  },
};
ipcMain.handle('call', (e, name, ...a) => { if (!e.senderFrame?.url.startsWith('board://app/')) throw new Error('not allowed'); if (!Object.hasOwn(calls, name)) throw new Error('unknown'); return calls[name](...a); });
ipcMain.on('live', (_e, m) => hub.live(m));

function trayOn(on) {
  if (!on) { tray?.destroy(); tray = null; return; } if (tray) return;
  try { tray = new Tray(nativeImage.createFromPath(ICON)); } catch { return; }
  tray.setToolTip('Whiteboard'); tray.on('click', open); tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open Whiteboard', click: open }, { label: 'Quit', click: () => { leaving = true; app.quit(); } }]));
}
function open() {
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return; }
  let at = hub.settings.window || {}; if (at.width) { const a = screen.getDisplayMatching(at).workArea; if (at.x + 100 > a.x + a.width || at.x + at.width < a.x + 100 || at.y < a.y - 20 || at.y + 60 > a.y + a.height) at = { max: at.max }; }     // the screen it was on may be gone
  win = new BrowserWindow({ width: 1320, height: 840, ...at, minWidth: 380, minHeight: 420, show: false, backgroundColor: '#08262f', title: 'Whiteboard', icon: ICON, webPreferences: { preload: path.join(HERE, 'preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  if (at.max) win.maximize(); win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('before-input-event', (e, k) => { if (k.type === 'keyDown' && k.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); } if (k.type === 'keyDown' && k.key === 'F12') win.webContents.openDevTools({ mode: 'detach' }); });
  win.on('close', e => {
    hub.settings.window = { ...win.getNormalBounds(), max: win.isMaximized() }; hub.saveSettings(); hub.pairing = false;
    if (!leaving && hub.settings.tray && tray) { e.preventDefault(); win.hide(); }
  });
  win.on('closed', () => { win = null; }); win.loadURL('board://app/index.html');
}
app.on('second-instance', open); app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { leaving = true; }); app.on('will-quit', () => hub?.stop());

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  protocol.handle('board', async q => { const f = inside(UI, new URL(q.url).pathname === '/' ? '/index.html' : new URL(q.url).pathname); if (!f || !fs.existsSync(f)) return new Response('', { status: 404 }); return net.fetch(pathToFileURL(f).toString()); });
  session.defaultSession.setPermissionRequestHandler((_w, p, cb) => cb(['clipboard-sanitized-write', 'persistent-storage', 'fullscreen'].includes(p)));
  hub = new Hub({ dir: app.getPath('userData'), ui: UI, apk: path.join(HERE, 'Whiteboard.apk'), port: +(process.env.WHITEBOARD_PORT ?? 8791), obs: +(process.env.WHITEBOARD_OBS ?? 8792) });
  hub.on('ops', ops => send('ops', ops)); hub.on('live', m => send('live', m)); hub.on('status', () => send('status', status()));
  await hub.start().catch(e => dialog.showErrorBox('Whiteboard', `The connection to your phone could not start (${e.message}). Drawing on the laptop still works.`));
  trayOn(!!hub.settings.tray); open();
});
