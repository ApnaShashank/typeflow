import path from 'path';
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, powerSaveBlocker, shell } from 'electron';
import {
  checkDestinationConflicts,
  DEFAULT_EXCLUDED_DIRS,
  scanSourceProject,
  verifyFilesAgainstSource,
} from './projectScanner';
import {
  detectEditors,
  installBridgeExtensionForDefaultVSCode,
  launchEditorWithFolder,
} from './editorIntegration';
import { VSCodeBridgeServer } from './vscodeBridge';
import { SessionStore } from './sessionStore';
import { TypingEngine } from './typingEngine';
import { getForegroundWindowInfo } from './win32Keyboard';
import type { EditorDetectionResult, PersistedSession, ProjectNode, TypingSettings } from './types';

let mainWindow: BrowserWindow | null = null;
let bridge: VSCodeBridgeServer | null = null;
let sessionStore: SessionStore | null = null;
let engine: TypingEngine | null = null;
let powerSaveId: number | null = null;

function getExtensionSourceDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'vscode-extension');
  }
  return path.join(__dirname, '..', 'vscode-extension');
}

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#111318',
    title: 'TypeFlow — Folder-to-VS Code Auto Typing System',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else if (!app.isPackaged && process.env.NODE_ENV !== 'production') {
    void mainWindow.loadURL('http://localhost:5173');
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerShortcuts(): void {
  globalShortcut.register('F6', () => {
    sendToRenderer('shortcut:start', null);
  });

  globalShortcut.register('F7', () => {
    if (!engine) return;
    const st = engine.getStatus();
    if (st === 'running') {
      engine.pause();
    } else if (
      st === 'paused' ||
      st === 'paused_focus_loss' ||
      st === 'paused_file_complete'
    ) {
      engine.resume();
    }
  });

  globalShortcut.register('F8', () => {
    if (engine) {
      engine.emergencyStop();
    }
  });
}

app.whenReady().then(async () => {
  try {
    installBridgeExtensionForDefaultVSCode(getExtensionSourceDir());
  } catch {
    // Non-fatal if ~/.vscode/extensions is unavailable
  }

  sessionStore = new SessionStore(app.getPath('userData'));
  bridge = new VSCodeBridgeServer();
  await bridge.start();

  engine = new TypingEngine(bridge, sessionStore);

  bridge.on('stateChanged', (state) => {
    sendToRenderer('bridge:state', state);
  });

  engine.on('progress', (snapshot) => {
    if (snapshot.status === 'running' && powerSaveId === null) {
      powerSaveId = powerSaveBlocker.start('prevent-display-sleep');
    } else if (snapshot.status !== 'running' && powerSaveId !== null) {
      if (powerSaveBlocker.isStarted(powerSaveId)) {
        powerSaveBlocker.stop(powerSaveId);
      }
      powerSaveId = null;
    }
    sendToRenderer('engine:progress', snapshot);
  });

  engine.on('log', (entry) => {
    sendToRenderer('engine:log', entry);
  });

  engine.on('fileStatus', (update) => {
    sendToRenderer('engine:fileStatus', update);
  });

  createWindow();
  registerShortcuts();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (powerSaveId !== null && powerSaveBlocker.isStarted(powerSaveId)) {
    powerSaveBlocker.stop(powerSaveId);
    powerSaveId = null;
  }
  bridge?.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// IPC Handlers

ipcMain.handle('dialog:selectFolder', async (_event, title?: string) => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: title || 'Select Folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }
  return result.filePaths[0];
});

ipcMain.handle(
  'project:scan',
  async (_event, sourceFolder: string, excludedDirs?: string[]) => {
    return scanSourceProject(sourceFolder, excludedDirs || DEFAULT_EXCLUDED_DIRS);
  }
);

ipcMain.handle(
  'project:checkConflicts',
  async (_event, destinationFolder: string, files: ProjectNode[]) => {
    return checkDestinationConflicts(destinationFolder, files);
  }
);

ipcMain.handle(
  'project:verify',
  async (
    _event,
    sourceFolder: string,
    destinationFolder: string,
    relativePaths: string[]
  ) => {
    return verifyFilesAgainstSource(sourceFolder, destinationFolder, relativePaths);
  }
);

ipcMain.handle('editors:detect', async () => {
  return detectEditors();
});

ipcMain.handle(
  'editors:launch',
  async (
    _event,
    payload: {
      editor: EditorDetectionResult;
      destinationFolder: string;
      useIsolatedProfile: boolean;
      customCommand?: string;
    }
  ) => {
    launchEditorWithFolder({
      editor: payload.editor,
      destinationFolder: payload.destinationFolder,
      useIsolatedProfile: payload.useIsolatedProfile,
      appDataDir: app.getPath('userData'),
      extensionSourceDir: getExtensionSourceDir(),
      customCommand: payload.customCommand,
    });
    return { launched: true };
  }
);

ipcMain.handle('bridge:getState', async () => {
  return bridge?.getState() || null;
});

ipcMain.handle('bridge:setTargetWorkspace', async (_event, workspaceFolder: string | null) => {
  bridge?.setTargetWorkspace(workspaceFolder);
  return bridge?.getState() || null;
});

ipcMain.handle('window:getForeground', async () => {
  return getForegroundWindowInfo();
});

ipcMain.handle(
  'engine:start',
  async (
    _event,
    payload: {
      sourceFolder: string;
      destinationFolder: string;
      files: ProjectNode[];
      settings: TypingSettings;
      resumeFromSession?: PersistedSession | null;
    }
  ) => {
    if (!engine || !bridge) throw new Error('Engine not initialized');

    bridge.setTargetWorkspace(payload.destinationFolder);

    const needsBridge =
      payload.settings.editorKind === 'vscode' ||
      payload.settings.editorKind === 'insiders';

    if (needsBridge && !bridge.isConnected()) {
      const editors = await detectEditors();
      const targetEditor = editors.find((e) => e.kind === payload.settings.editorKind);
      if (!targetEditor || !targetEditor.available) {
        throw new Error(`${payload.settings.editorKind} is not installed or detected.`);
      }

      sendToRenderer('engine:log', {
        id: Date.now().toString(),
        timestamp: new Date().toISOString(),
        level: 'info',
        message: `Auto-launching ${targetEditor.name} for ${payload.destinationFolder} and waiting for bridge connection...`,
      });

      launchEditorWithFolder({
        editor: targetEditor,
        destinationFolder: payload.destinationFolder,
        useIsolatedProfile: payload.settings.useIsolatedProfile,
        appDataDir: app.getPath('userData'),
        extensionSourceDir: getExtensionSourceDir(),
        customCommand: payload.settings.customEditorCommand,
      });

      const connected = await new Promise<boolean>((resolve) => {
        if (bridge?.isConnected()) {
          resolve(true);
          return;
        }
        const timer = setTimeout(() => {
          bridge?.off('connectionChanged', onConn);
          resolve(false);
        }, 20000);
        const onConn = (isConn: boolean) => {
          if (isConn) {
            clearTimeout(timer);
            bridge?.off('connectionChanged', onConn);
            resolve(true);
          }
        };
        bridge?.on('connectionChanged', onConn);
      });

      if (!connected) {
        sendToRenderer('engine:log', {
          id: Date.now().toString(),
          timestamp: new Date().toISOString(),
          level: 'error',
          message:
            'Timed out waiting for VS Code Bridge to connect (20s). Ensure VS Code opened the destination folder.',
        });
        return { started: false };
      }
    }

    // Fire and forget the async loop; progress arrives via events
    void engine.start(payload).catch((err) => {
      sendToRenderer('engine:log', {
        id: Date.now().toString(),
        timestamp: new Date().toISOString(),
        level: 'error',
        message: `Engine error: ${err instanceof Error ? err.message : String(err)}`,
      });
    });
    return { started: true };
  }
);

ipcMain.handle('engine:pause', async () => {
  engine?.pause();
});

ipcMain.handle('engine:resume', async () => {
  engine?.resume();
});

ipcMain.handle('engine:stop', async () => {
  engine?.stop();
});

ipcMain.handle('engine:emergencyStop', async () => {
  engine?.emergencyStop();
});

ipcMain.handle('engine:updateSettings', async (_event, settings: TypingSettings) => {
  engine?.updateSettings(settings);
});

ipcMain.handle('session:load', async () => {
  return sessionStore?.load() || null;
});

ipcMain.handle('session:clear', async () => {
  sessionStore?.clear();
});

ipcMain.handle('shell:openExternal', async (_event, url: string) => {
  if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
    await shell.openExternal(url);
  }
});
