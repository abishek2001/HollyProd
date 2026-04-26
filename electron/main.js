const { app, BrowserWindow, session, ipcMain } = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const fs = require('fs');

const isDev = process.env.NODE_ENV === 'development';
let mainWindow = null;
let backendProcess = null;

function loadEnv() {
  const envPath = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return {};
  const env = {};
  for (const line of fs.readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#')) env[m[1]] = m[2];
  }
  return env;
}

function startBackend() {
  if (isDev) {
    console.log('[electron] dev mode — assuming backend is started manually (npm run dev:backend)');
    return;
  }
  const backendDir = path.join(__dirname, '..', 'backend');
  const venvPython = process.platform === 'win32'
    ? path.join(backendDir, '.venv', 'Scripts', 'python.exe')
    : path.join(backendDir, '.venv', 'bin', 'python');
  const python = fs.existsSync(venvPython) ? venvPython : 'python';

  backendProcess = spawn(python, ['-m', 'uvicorn', 'main:app', '--port', '8787'], {
    cwd: backendDir,
    env: { ...process.env, ...loadEnv() },
    stdio: 'inherit',
  });

  backendProcess.on('exit', (code) => {
    console.log(`[electron] backend exited with code ${code}`);
    backendProcess = null;
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1280,
    minHeight: 800,
    backgroundColor: '#0a0a0f',
    title: 'HollyProd',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => { mainWindow = null; });
}

function grantMediaPermissions() {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowed = [
      'media', 'microphone', 'camera', 'audioCapture', 'videoCapture',
      'fullscreen', 'window-management', 'display-capture',
    ];
    callback(allowed.includes(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => {
    const allowed = [
      'media', 'microphone', 'camera', 'audioCapture', 'videoCapture',
      'fullscreen', 'window-management', 'display-capture',
    ];
    return allowed.includes(permission);
  });
}

app.whenReady().then(() => {
  Object.assign(process.env, loadEnv());
  grantMediaPermissions();
  startBackend();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (backendProcess) {
    try { backendProcess.kill(); } catch (_) {}
  }
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('app:get-config', () => {
  const env = loadEnv();
  return {
    backendUrl: `http://127.0.0.1:${env.BACKEND_PORT || 8787}`,
    hasGemini: !!env.GEMINI_API_KEY,
    hasOpenAI: !!env.OPENAI_API_KEY,
    hasElevenLabs: !!env.ELEVENLABS_API_KEY,
    hasGrok: !!env.GROK_API_KEY,
    geminiApiKey: env.GEMINI_API_KEY || '',
  };
});
