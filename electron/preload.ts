import { contextBridge, ipcRenderer } from 'electron';
import type {
  EditorDetectionResult,
  FileExecutionStatus,
  LogEntry,
  PersistedSession,
  ProgressSnapshot,
  ProjectNode,
  TypingSettings,
} from './types';
import type { BridgeEditorState } from './vscodeBridge';

const api = {
  selectFolder: (title?: string): Promise<string | null> =>
    ipcRenderer.invoke('dialog:selectFolder', title),

  scanProject: (sourceFolder: string, excludedDirs?: string[]) =>
    ipcRenderer.invoke('project:scan', sourceFolder, excludedDirs),

  checkConflicts: (destinationFolder: string, files: ProjectNode[]) =>
    ipcRenderer.invoke('project:checkConflicts', destinationFolder, files),

  verifyProject: (
    sourceFolder: string,
    destinationFolder: string,
    relativePaths: string[]
  ) => ipcRenderer.invoke('project:verify', sourceFolder, destinationFolder, relativePaths),

  detectEditors: (): Promise<EditorDetectionResult[]> =>
    ipcRenderer.invoke('editors:detect'),

  launchEditor: (payload: {
    editor: EditorDetectionResult;
    destinationFolder: string;
    useIsolatedProfile: boolean;
    customCommand?: string;
  }) => ipcRenderer.invoke('editors:launch', payload),

  getBridgeState: (): Promise<BridgeEditorState | null> =>
    ipcRenderer.invoke('bridge:getState'),

  setTargetWorkspace: (workspaceFolder: string | null): Promise<BridgeEditorState | null> =>
    ipcRenderer.invoke('bridge:setTargetWorkspace', workspaceFolder),

  getForegroundWindow: () => ipcRenderer.invoke('window:getForeground'),

  startTyping: (payload: {
    sourceFolder: string;
    destinationFolder: string;
    files: ProjectNode[];
    settings: TypingSettings;
    resumeFromSession?: PersistedSession | null;
  }) => ipcRenderer.invoke('engine:start', payload),

  pauseTyping: () => ipcRenderer.invoke('engine:pause'),
  resumeTyping: () => ipcRenderer.invoke('engine:resume'),
  stopTyping: () => ipcRenderer.invoke('engine:stop'),
  emergencyStop: () => ipcRenderer.invoke('engine:emergencyStop'),
  updateSettings: (settings: TypingSettings) =>
    ipcRenderer.invoke('engine:updateSettings', settings),

  loadSession: (): Promise<PersistedSession | null> => ipcRenderer.invoke('session:load'),
  clearSession: () => ipcRenderer.invoke('session:clear'),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('shell:openExternal', url),

  onBridgeState: (cb: (state: BridgeEditorState) => void) => {
    const listener = (_: unknown, data: BridgeEditorState) => cb(data);
    ipcRenderer.on('bridge:state', listener);
    return () => {
      ipcRenderer.removeListener('bridge:state', listener);
    };
  },

  onProgress: (cb: (snapshot: ProgressSnapshot) => void) => {
    const listener = (_: unknown, data: ProgressSnapshot) => cb(data);
    ipcRenderer.on('engine:progress', listener);
    return () => {
      ipcRenderer.removeListener('engine:progress', listener);
    };
  },

  onLog: (cb: (entry: LogEntry) => void) => {
    const listener = (_: unknown, data: LogEntry) => cb(data);
    ipcRenderer.on('engine:log', listener);
    return () => {
      ipcRenderer.removeListener('engine:log', listener);
    };
  },

  onFileStatus: (
    cb: (update: {
      relativePath: string;
      status: FileExecutionStatus;
      errorMessage?: string;
      verified?: boolean;
    }) => void
  ) => {
    const listener = (
      _: unknown,
      data: {
        relativePath: string;
        status: FileExecutionStatus;
        errorMessage?: string;
        verified?: boolean;
      }
    ) => cb(data);
    ipcRenderer.on('engine:fileStatus', listener);
    return () => {
      ipcRenderer.removeListener('engine:fileStatus', listener);
    };
  },

  onShortcutStart: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('shortcut:start', listener);
    return () => {
      ipcRenderer.removeListener('shortcut:start', listener);
    };
  },
};

export type TypeFlowAPI = typeof api;

contextBridge.exposeInMainWorld('typeflow', api);
