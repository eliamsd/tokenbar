'use strict';
const {
  app,
  BrowserWindow,
  ipcMain,
  screen,
  Tray,
  Menu,
  nativeImage,
  globalShortcut,
  shell,
} = require('electron');
const path = require('path');
const fs = require('fs');
const { UsageTracker } = require('./usage');

const WIDTH = 540;
const BAR_H = 40;
const PANEL_H = 236;
const MARGIN = 10;
const POLL_MS = 5_000;
const TOGGLE_SHORTCUT = 'CommandOrControl+Shift+U';

let win = null;
let tray = null;
let tracker = null;
let expanded = false;
let settings = null;
let pollTimer = null;

// ---------- settings ----------
const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
const DEFAULTS = { includeCacheReads: true, weekStartsOn: 1, x: null, bottom: null, period: 'today' };

function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) };
  } catch {
    return { ...DEFAULTS };
  }
}
function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2));
  } catch {
    /* non-fatal */
  }
}

// ---------- geometry ----------
function defaultAnchor() {
  const wa = screen.getPrimaryDisplay().workArea;
  return { x: Math.round(wa.x + (wa.width - WIDTH) / 2), bottom: wa.y + wa.height - MARGIN };
}

function anchorIsVisible(a) {
  if (a.x == null || a.bottom == null) return false;
  return screen.getAllDisplays().some(({ workArea: wa }) => {
    return (
      a.x + WIDTH > wa.x + 20 &&
      a.x < wa.x + wa.width - 20 &&
      a.bottom > wa.y + BAR_H &&
      a.bottom <= wa.y + wa.height + 4
    );
  });
}

function currentAnchor() {
  const a = { x: settings.x, bottom: settings.bottom };
  return anchorIsVisible(a) ? a : defaultAnchor();
}

function boundsFor(isExpanded) {
  const a = currentAnchor();
  const h = isExpanded ? BAR_H + PANEL_H : BAR_H;
  return { x: a.x, y: a.bottom - h, width: WIDTH, height: h };
}

let applyingBounds = false;
function applyBounds() {
  if (!win) return;
  applyingBounds = true;
  win.setBounds(boundsFor(expanded));
  setTimeout(() => (applyingBounds = false), 150);
}

// ---------- window ----------
function createWindow() {
  win = new BrowserWindow({
    ...boundsFor(false),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    title: 'Tokenbar',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.showInactive());

  let moveTimer = null;
  win.on('move', () => {
    if (applyingBounds) return;
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => {
      if (!win) return;
      const b = win.getBounds();
      settings.x = b.x;
      settings.bottom = b.y + b.height;
      saveSettings();
    }, 300);
  });

  // Links open in the real browser, never inside the widget.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  // Windows: right-clicking a drag region opens the system menu; show ours instead.
  win.on('system-context-menu', (e) => {
    e.preventDefault();
    buildMenu().popup({ window: win });
  });

  win.on('closed', () => (win = null));
}

function toggleVisible() {
  if (!win) return createWindow();
  if (win.isVisible()) win.hide();
  else win.showInactive();
  refreshTrayMenu();
}

// ---------- data ----------
function payload() {
  return {
    summary: tracker.summary(Date.now(), { weekStartsOn: settings.weekStartsOn }),
    settings: { includeCacheReads: settings.includeCacheReads, period: settings.period },
    expanded,
  };
}

async function tick() {
  try {
    await tracker.scan();
  } catch (e) {
    console.error('[tokenbar] scan failed', e);
  }
  if (win && !win.isDestroyed()) win.webContents.send('usage:update', payload());
}

function broadcast() {
  if (win && !win.isDestroyed()) win.webContents.send('usage:update', payload());
  refreshTrayMenu();
}

// ---------- tray ----------
function trayIcon() {
  const file = process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png';
  const img = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', file));
  if (process.platform === 'darwin') img.setTemplateImage(true);
  return img;
}

function buildMenu() {
  const canLogin = process.platform === 'darwin' || process.platform === 'win32';
  return Menu.buildFromTemplate([
    { label: win && win.isVisible() ? 'Hide widget' : 'Show widget', accelerator: TOGGLE_SHORTCUT, click: toggleVisible },
    { type: 'separator' },
    {
      label: 'Count cache reads',
      type: 'checkbox',
      checked: settings.includeCacheReads,
      click: (mi) => {
        settings.includeCacheReads = mi.checked;
        saveSettings();
        broadcast();
      },
    },
    {
      label: 'Week starts on',
      submenu: [
        ['Monday', 1],
        ['Sunday', 0],
      ].map(([label, v]) => ({
        label,
        type: 'radio',
        checked: settings.weekStartsOn === v,
        click: () => {
          settings.weekStartsOn = v;
          saveSettings();
          broadcast();
        },
      })),
    },
    ...(canLogin
      ? [
          {
            label: 'Launch at login',
            type: 'checkbox',
            checked: app.getLoginItemSettings().openAtLogin,
            click: (mi) => app.setLoginItemSettings({ openAtLogin: mi.checked }),
          },
        ]
      : []),
    {
      label: 'Reset position',
      click: () => {
        settings.x = settings.bottom = null;
        saveSettings();
        applyBounds();
      },
    },
    { type: 'separator' },
    { label: 'Quit Tokenbar', role: 'quit' },
  ]);
}

function refreshTrayMenu() {
  if (tray) tray.setContextMenu(buildMenu());
}

// ---------- IPC ----------
ipcMain.handle('usage:get', () => payload());

ipcMain.handle('ui:setExpanded', (_e, v) => {
  expanded = !!v;
  applyBounds();
  return expanded;
});

ipcMain.handle('settings:set', (_e, patch) => {
  if (patch && typeof patch === 'object') {
    if (typeof patch.includeCacheReads === 'boolean') settings.includeCacheReads = patch.includeCacheReads;
    if (['hour', 'today', 'week', 'allTime'].includes(patch.period)) settings.period = patch.period;
    saveSettings();
    refreshTrayMenu();
  }
  return payload();
});

ipcMain.on('ui:menu', () => {
  if (win) buildMenu().popup({ window: win });
});

// ---------- lifecycle ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) win.showInactive();
  });

  app.whenReady().then(() => {
    if (process.platform === 'darwin' && app.dock) app.dock.hide();
    settings = loadSettings();
    tracker = new UsageTracker();
    createWindow();

    try {
      tray = new Tray(trayIcon());
      tray.setToolTip('Tokenbar — Claude token usage');
      tray.on('click', toggleVisible);
      refreshTrayMenu();
    } catch (e) {
      console.warn('[tokenbar] tray unavailable', e.message);
    }

    try {
      globalShortcut.register(TOGGLE_SHORTCUT, toggleVisible);
    } catch {
      /* shortcut taken */
    }

    screen.on('display-removed', applyBounds);
    screen.on('display-metrics-changed', applyBounds);

    tick();
    pollTimer = setInterval(tick, POLL_MS);
  });

  app.on('will-quit', () => {
    clearInterval(pollTimer);
    globalShortcut.unregisterAll();
  });

  // It's a widget: closing the window doesn't quit; use the tray or menu.
  app.on('window-all-closed', (e) => e.preventDefault && e.preventDefault());
}
