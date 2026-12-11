import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck2,
  FolderInput,
  FolderOutput,
  Gauge,
  Keyboard,
  MessageCircle,
  Moon,
  OctagonAlert,
  Pause,
  Phone,
  Play,
  Plug,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Square,
  Sun,
  Terminal,
  Unplug,
} from 'lucide-react';
import type {
  DestinationConflict,
  EditorDetectionResult,
  FileExecutionStatus,
  LogEntry,
  PersistedSession,
  ProgressSnapshot,
  ProjectNode,
  ScanResult,
  TypingSettings,
  VerificationResult,
} from '../electron/types';
import type { BridgeEditorState } from '../electron/vscodeBridge';
import { FileTree } from './components/FileTree';

const CONFIG_STORAGE_KEY = 'typeflow:config:v1';
const WHATSAPP_CHANNEL_URL = 'https://whatsapp.com/channel/0029Vb5sL50AzNbzJycvRg2p';
const SUPPORT_PHONE = '8808108802';

const DEFAULT_SETTINGS: TypingSettings = {
  charsPerMinute: 900,
  charDelayMs: 60,
  useCpmForDelay: true,
  lineBreakDelayMs: 60,
  betweenFilesDelayMs: 250,
  pauseAfterEachFile: false,
  editorKind: 'vscode',
  useIsolatedProfile: true,
  verifyAfterCompletion: true,
  allowOverwriteExisting: false,
  focusCheckIntervalMs: 250,
  saveWithCtrlS: true,
  customEditorCommand: '',
};

interface SavedConfig {
  theme?: 'dark' | 'light';
  sourceFolder?: string;
  destinationFolder?: string;
  excludedDirsText?: string;
  settings?: Partial<TypingSettings>;
}

function loadSavedConfig(): SavedConfig {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as SavedConfig;
  } catch {
    return {};
  }
}

const INITIAL_PROGRESS: ProgressSnapshot = {
  status: 'idle',
  sourceFolder: '',
  destinationFolder: '',
  totalFiles: 0,
  completedFiles: 0,
  failedFiles: 0,
  currentFileRelativePath: null,
  currentFileIndex: 0,
  totalCharacters: 0,
  charactersTyped: 0,
  currentFileTotalChars: 0,
  currentFileCharsTyped: 0,
  progressPercent: 0,
  elapsedMs: 0,
  estimatedRemainingMs: 0,
  currentCpm: 0,
  activeWindowTitle: '',
  errorMessage: null,
  lastSavedAt: null,
};

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '00:00:00';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

function flattenIncluded(nodes: ProjectNode[]): ProjectNode[] {
  const out: ProjectNode[] = [];
  const walk = (list: ProjectNode[]) => {
    for (const n of list) {
      if (n.type === 'directory') {
        if (n.included && n.children) walk(n.children);
      } else if (n.included && !n.isBinary) {
        out.push(n);
      }
    }
  };
  walk(nodes);
  return out;
}

function toggleNodeTree(
  nodes: ProjectNode[],
  targetRelPath: string,
  included: boolean
): ProjectNode[] {
  const markAllChildren = (node: ProjectNode, val: boolean): ProjectNode => {
    if (node.type === 'directory') {
      return {
        ...node,
        included: val,
        children: node.children?.map((c) => markAllChildren(c, val)),
      };
    }
    const nextIncluded = node.isBinary ? false : val;
    return {
      ...node,
      included: nextIncluded,
      status: nextIncluded ? 'pending' : 'skipped',
    };
  };

  return nodes.map((node) => {
    if (node.relativePath === targetRelPath) {
      return markAllChildren(node, included);
    }
    if (node.type === 'directory' && node.children) {
      return {
        ...node,
        children: toggleNodeTree(node.children, targetRelPath, included),
      };
    }
    return node;
  });
}

function updateNodeStatus(
  nodes: ProjectNode[],
  relativePath: string,
  status: FileExecutionStatus,
  errorMessage?: string,
  verified?: boolean
): ProjectNode[] {
  return nodes.map((node) => {
    if (node.type === 'file' && node.relativePath === relativePath) {
      return { ...node, status, errorMessage, verified };
    }
    if (node.type === 'directory' && node.children) {
      return {
        ...node,
        children: updateNodeStatus(node.children, relativePath, status, errorMessage, verified),
      };
    }
    return node;
  });
}

export default function App() {
  const initialConfig = useMemo(() => loadSavedConfig(), []);
  const [theme, setTheme] = useState<'dark' | 'light'>(initialConfig.theme || 'dark');
  const [sourceFolder, setSourceFolder] = useState(initialConfig.sourceFolder || '');
  const [destinationFolder, setDestinationFolder] = useState(
    initialConfig.destinationFolder || ''
  );
  const [excludedDirsText, setExcludedDirsText] = useState(
    initialConfig.excludedDirsText || 'node_modules, .git, .next, dist, build, coverage'
  );
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [tree, setTree] = useState<ProjectNode[]>([]);
  const [editors, setEditors] = useState<EditorDetectionResult[]>([]);
  const [bridgeState, setBridgeState] = useState<BridgeEditorState | null>(null);
  const [settings, setSettings] = useState<TypingSettings>({
    ...DEFAULT_SETTINGS,
    ...(initialConfig.settings || {}),
  });
  const [editorConfirmed, setEditorConfirmed] = useState(false);

  const [progress, setProgress] = useState<ProgressSnapshot>(INITIAL_PROGRESS);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [conflicts, setConflicts] = useState<DestinationConflict[]>([]);
  const [verification, setVerification] = useState<VerificationResult | null>(null);
  const [recoveredSession, setRecoveredSession] = useState<PersistedSession | null>(null);
  const [activeTab, setActiveTab] = useState<'logs' | 'settings'>('logs');
  const [isScanning, setIsScanning] = useState(false);

  const includedFiles = useMemo(() => flattenIncluded(tree), [tree]);
  const totalIncludedChars = useMemo(
    () => includedFiles.reduce((acc, f) => acc + f.charCount, 0),
    [includedFiles]
  );

  const selectedEditor = useMemo(
    () => editors.find((e) => e.kind === settings.editorKind) || editors[0] || null,
    [editors, settings.editorKind]
  );

  const isRunningOrPaused =
    progress.status === 'running' ||
    progress.status === 'paused' ||
    progress.status === 'paused_focus_loss' ||
    progress.status === 'paused_file_complete' ||
    progress.status === 'stopping';

  const appendLog = useCallback((entry: LogEntry) => {
    setLogs((prev) => [entry, ...prev].slice(0, 400));
  }, []);

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark', 'light');
    root.classList.add(theme);
  }, [theme]);

  // Persist folders, exclusions, theme, and settings across restarts
  useEffect(() => {
    try {
      const payload: SavedConfig = {
        theme,
        sourceFolder,
        destinationFolder,
        excludedDirsText,
        settings,
      };
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [theme, sourceFolder, destinationFolder, excludedDirsText, settings]);

  // Auto-scan saved source folder on initial mount
  useEffect(() => {
    if (initialConfig.sourceFolder) {
      void runScan(initialConfig.sourceFolder);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep bridge target workspace synced with destinationFolder
  useEffect(() => {
    void window.typeflow.setTargetWorkspace(destinationFolder || null);
  }, [destinationFolder]);

  // Push live settings changes to the active typing engine immediately
  useEffect(() => {
    if (isRunningOrPaused) {
      void window.typeflow.updateSettings(settings);
    }
  }, [isRunningOrPaused, settings]);

  useEffect(() => {
    void window.typeflow.detectEditors().then(setEditors);
    void window.typeflow.getBridgeState().then(setBridgeState);
    void window.typeflow.loadSession().then((sess) => {
      if (sess && sess.wasInterrupted) {
        setRecoveredSession(sess);
      }
    });

    const unsubBridge = window.typeflow.onBridgeState(setBridgeState);
    const unsubProg = window.typeflow.onProgress(setProgress);
    const unsubLog = window.typeflow.onLog(appendLog);
    const unsubFile = window.typeflow.onFileStatus((upd) => {
      setTree((prev) =>
        updateNodeStatus(prev, upd.relativePath, upd.status, upd.errorMessage, upd.verified)
      );
    });

    return () => {
      unsubBridge();
      unsubProg();
      unsubLog();
      unsubFile();
    };
  }, [appendLog]);

  const runScan = useCallback(
    async (folderPath: string) => {
      if (!folderPath) return;
      setIsScanning(true);
      setVerification(null);
      try {
        const excluded = excludedDirsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const res: ScanResult = await window.typeflow.scanProject(folderPath, excluded);
        setScanResult(res);
        setTree(res.tree);
        appendLog({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          level: 'info',
          message: `Scanned ${res.includedFiles} included files (${res.totalCharacters.toLocaleString()} chars), ${res.binaryFilesSkipped} binary files skipped.`,
        });
      } catch (err) {
        appendLog({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          level: 'error',
          message: `Scan failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      } finally {
        setIsScanning(false);
      }
    },
    [appendLog, excludedDirsText]
  );

  const handleBrowseSource = async () => {
    const dir = await window.typeflow.selectFolder('Select Source Project Folder');
    if (dir) {
      setSourceFolder(dir);
      await runScan(dir);
    }
  };

  const handleBrowseDest = async () => {
    const dir = await window.typeflow.selectFolder('Select Destination Folder');
    if (dir) {
      setDestinationFolder(dir);
      setVerification(null);
    }
  };

  const handleLaunchEditor = async () => {
    if (!destinationFolder || !selectedEditor) return;
    await window.typeflow.launchEditor({
      editor: selectedEditor,
      destinationFolder,
      useIsolatedProfile: settings.useIsolatedProfile,
      customCommand: settings.customEditorCommand,
    });
    appendLog({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level: 'info',
      message: `Launched ${selectedEditor.name} with destination folder: ${destinationFolder}`,
    });
  };

  const handleStart = useCallback(
    async (resumeSess?: PersistedSession | null) => {
      if (!sourceFolder || !destinationFolder) {
        appendLog({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          level: 'error',
          message: 'Select both Source Folder and Destination Folder before starting.',
        });
        return;
      }
      if (includedFiles.length === 0) {
        appendLog({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          level: 'error',
          message: 'No files selected for typing.',
        });
        return;
      }
      if (!editorConfirmed) {
        appendLog({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          level: 'warn',
          message: 'Please confirm that the target editor window is open and ready.',
        });
        return;
      }

      if (!settings.allowOverwriteExisting && !resumeSess) {
        const foundConflicts: DestinationConflict[] =
          await window.typeflow.checkConflicts(destinationFolder, includedFiles);
        if (foundConflicts.length > 0) {
          setConflicts(foundConflicts);
          appendLog({
            id: crypto.randomUUID(),
            timestamp: new Date().toISOString(),
            level: 'warn',
            message: `Blocked: ${foundConflicts.length} destination file(s) already exist. Enable overwrite or choose an empty folder.`,
          });
          return;
        }
      }

      setConflicts([]);
      setVerification(null);
      await window.typeflow.startTyping({
        sourceFolder,
        destinationFolder,
        files: includedFiles,
        settings,
        resumeFromSession: resumeSess || null,
      });
    },
    [
      appendLog,
      destinationFolder,
      editorConfirmed,
      includedFiles,
      settings,
      sourceFolder,
    ]
  );

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark', 'light');
    root.classList.add(theme);
  }, [theme]);

  // Persist folders, exclusions, theme, and settings across restarts
  useEffect(() => {
    try {
      const payload: SavedConfig = {
        theme,
        sourceFolder,
        destinationFolder,
        excludedDirsText,
        settings,
      };
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [theme, sourceFolder, destinationFolder, excludedDirsText, settings]);

  // Auto-scan saved source folder on initial mount
  useEffect(() => {
    if (initialConfig.sourceFolder) {
      void runScan(initialConfig.sourceFolder);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep bridge target workspace synced with destinationFolder
  useEffect(() => {
    void window.typeflow.setTargetWorkspace(destinationFolder || null);
  }, [destinationFolder]);

  // Push live settings changes to the active typing engine immediately
  useEffect(() => {
    if (isRunningOrPaused) {
      void window.typeflow.updateSettings(settings);
    }
  }, [isRunningOrPaused, settings]);

  useEffect(() => {
    const unsubShortcut = window.typeflow.onShortcutStart(() => {
      if (!isRunningOrPaused) {
        void handleStart(null);
      }
    });
    return () => {
      unsubShortcut();
    };
  }, [handleStart, isRunningOrPaused]);

  const handleRestoreSession = async () => {
    if (!recoveredSession) return;
    setSourceFolder(recoveredSession.sourceFolder);
    setDestinationFolder(recoveredSession.destinationFolder);
    setSettings(recoveredSession.settings);
    await runScan(recoveredSession.sourceFolder);
    appendLog({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level: 'info',
      message: `Loaded interrupted session (${recoveredSession.completedFiles.length} completed). Review and press Start when ready.`,
    });
  };

  const handleVerifyAll = async () => {
    if (!sourceFolder || !destinationFolder || includedFiles.length === 0) return;
    const res = await window.typeflow.verifyProject(
      sourceFolder,
      destinationFolder,
      includedFiles.map((f) => f.relativePath)
    );
    setVerification(res);
    appendLog({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level: res.mismatched.length === 0 && res.missing.length === 0 ? 'success' : 'warn',
      message: `Verification: ${res.matched}/${res.totalChecked} exact match, ${res.mismatched.length} mismatched, ${res.missing.length} missing.`,
    });
  };

  const isPausedState =
    progress.status === 'paused' ||
    progress.status === 'paused_focus_loss' ||
    progress.status === 'paused_file_complete';

  return (
    <div className="h-screen w-screen bg-[var(--tf-bg)] text-[var(--tf-text)] flex flex-col overflow-hidden select-none transition-colors">
      {/* Top Bar */}
      <header className="h-13 px-5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-md bg-[var(--tf-accent)]/15 border border-[var(--tf-accent)]/40 flex items-center justify-center">
            <Keyboard className="w-4 h-4 text-[var(--tf-accent)]" />
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-tight text-[var(--tf-text)]">
              TypeFlow
            </h1>
            <p className="text-[11px] text-[var(--tf-muted)]">
              Folder-to-VS Code Deterministic Auto Typing System
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {/* VS Code Connection Status */}
          <div
            className={`flex items-center gap-2 px-3 py-1.5 rounded-md border text-xs font-medium ${
              bridgeState?.connected
                ? 'bg-[#34D399]/10 border-[#34D399]/30 text-[#10B981]'
                : 'bg-[#F87171]/10 border-[#F87171]/30 text-[#EF4444]'
            }`}
          >
            {bridgeState?.connected ? (
              <>
                <Plug className="w-3.5 h-3.5" />
                <span>Connected</span>
                {bridgeState.appName && (
                  <span className="text-[11px] opacity-80">({bridgeState.appName})</span>
                )}
              </>
            ) : (
              <>
                <Unplug className="w-3.5 h-3.5" />
                <span>Disconnected</span>
              </>
            )}
          </div>

          <div className="hidden lg:block px-2.5 py-1 rounded border border-[var(--tf-border)] bg-[var(--tf-bg)] text-[11px] text-[var(--tf-muted)]">
            F6 Start · F7 Pause/Resume · F8 Emergency Stop
          </div>

          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            className="p-2 rounded-md border border-[var(--tf-border)] bg-[var(--tf-bg)] text-[var(--tf-text)] hover:bg-[var(--tf-surface-2)]"
            title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-[#FBBF24]" />
            ) : (
              <Moon className="w-4 h-4 text-[#4F6FE8]" />
            )}
          </button>
        </div>
      </header>

      {/* Recovery Banner */}
      {recoveredSession && (
        <div className="px-5 py-2.5 bg-[#7C9CFF]/10 border-b border-[#7C9CFF]/30 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2">
            <RotateCcw className="w-4 h-4 text-[#7C9CFF]" />
            <span>
              Previous interrupted session found ({recoveredSession.completedFiles.length} files
              completed, saved {new Date(recoveredSession.savedAt).toLocaleString()}).
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRestoreSession}
              className="px-2.5 py-1 rounded bg-[#7C9CFF] text-[#111318] font-medium hover:opacity-90"
            >
              Load Session
            </button>
            <button
              type="button"
              onClick={() => {
                void window.typeflow.clearSession();
                setRecoveredSession(null);
              }}
              className="px-2.5 py-1 rounded border border-[#303440] text-[#9CA3AF] hover:text-[#F5F5F5]"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 grid grid-cols-12 gap-4 p-4 overflow-hidden">
        {/* Left Column: Folders & File Tree */}
        <div className="col-span-5 flex flex-col gap-4 overflow-hidden">
          {/* Folder Selectors */}
          <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-lg p-3.5 space-y-3 shrink-0">
            <div>
              <label className="text-[11px] uppercase tracking-wider text-[var(--tf-muted)] font-medium flex items-center gap-1.5 mb-1.5">
                <FolderInput className="w-3.5 h-3.5 text-[var(--tf-accent)]" />
                Source Folder
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={sourceFolder}
                  readOnly
                  placeholder="Select existing project folder..."
                  className="flex-1 bg-[var(--tf-bg)] border border-[var(--tf-border)] rounded px-2.5 py-1.5 text-xs text-[var(--tf-text)] truncate"
                />
                <button
                  type="button"
                  disabled={isRunningOrPaused}
                  onClick={handleBrowseSource}
                  className="px-3 py-1.5 rounded bg-[var(--tf-surface-2)] hover:opacity-85 border border-[var(--tf-border)] text-xs font-medium disabled:opacity-40"
                >
                  Browse
                </button>
              </div>
            </div>

            <div>
              <label className="text-[11px] uppercase tracking-wider text-[var(--tf-muted)] font-medium flex items-center gap-1.5 mb-1.5">
                <FolderOutput className="w-3.5 h-3.5 text-[var(--tf-accent)]" />
                Destination Folder
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={destinationFolder}
                  readOnly
                  placeholder="Select target folder for recreation..."
                  className="flex-1 bg-[var(--tf-bg)] border border-[var(--tf-border)] rounded px-2.5 py-1.5 text-xs text-[var(--tf-text)] truncate"
                />
                <button
                  type="button"
                  disabled={isRunningOrPaused}
                  onClick={handleBrowseDest}
                  className="px-3 py-1.5 rounded bg-[var(--tf-surface-2)] hover:opacity-85 border border-[var(--tf-border)] text-xs font-medium disabled:opacity-40"
                >
                  Browse
                </button>
              </div>
            </div>

            <div>
              <label className="text-[11px] text-[var(--tf-muted)] block mb-1">
                Excluded Directories (comma-separated)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={excludedDirsText}
                  disabled={isRunningOrPaused}
                  onChange={(e) => setExcludedDirsText(e.target.value)}
                  className="flex-1 bg-[var(--tf-bg)] border border-[var(--tf-border)] rounded px-2.5 py-1 text-xs text-[var(--tf-text)]"
                />
                <button
                  type="button"
                  disabled={!sourceFolder || isRunningOrPaused || isScanning}
                  onClick={() => runScan(sourceFolder)}
                  className="px-2.5 py-1 rounded bg-[var(--tf-surface-2)] hover:opacity-85 border border-[var(--tf-border)] text-xs flex items-center gap-1 disabled:opacity-40"
                  title="Rescan source folder"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
                  Scan
                </button>
              </div>
            </div>
          </section>

          {/* Project File Tree */}
          <section className="flex-1 bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-lg flex flex-col overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-[var(--tf-border)] flex items-center justify-between shrink-0">
              <span className="text-xs font-medium text-[var(--tf-text)]">Project File Tree</span>
              <span className="text-[11px] text-[var(--tf-muted)] tabular-nums">
                {includedFiles.length} files · {totalIncludedChars.toLocaleString()} chars
                {scanResult && scanResult.binaryFilesSkipped > 0
                  ? ` · ${scanResult.binaryFilesSkipped} binary skipped`
                  : ''}
              </span>
            </div>
            <div className="flex-1 overflow-y-auto px-1">
              <FileTree
                nodes={tree}
                disabled={isRunningOrPaused}
                currentFileRelativePath={progress.currentFileRelativePath}
                onToggleInclude={(rel, inc) =>
                  setTree((prev) => toggleNodeTree(prev, rel, inc))
                }
              />
            </div>
          </section>
        </div>

        {/* Right Column: Editor Integration, Controls, Dashboard, Logs/Settings */}
        <div className="col-span-7 flex flex-col gap-4 overflow-hidden">
          {/* VS Code Integration & Controls Card */}
          <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-lg p-3.5 space-y-3 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <label className="text-xs text-[var(--tf-muted)]">Target Editor:</label>
                <select
                  value={settings.editorKind}
                  disabled={isRunningOrPaused}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      editorKind: e.target.value as TypingSettings['editorKind'],
                    }))
                  }
                  className="bg-[var(--tf-bg)] border border-[var(--tf-border)] rounded px-2.5 py-1 text-xs text-[var(--tf-text)]"
                >
                  {editors.map((ed) => (
                    <option key={ed.kind} value={ed.kind}>
                      {ed.name} {ed.available ? (ed.version ? `(${ed.version})` : '(Detected)') : '(Not Found)'}
                    </option>
                  ))}
                  <option value="custom">Custom Editor</option>
                </select>

                <button
                  type="button"
                  disabled={!destinationFolder || !selectedEditor?.available || isRunningOrPaused}
                  onClick={handleLaunchEditor}
                  className="px-3 py-1.5 rounded bg-[#7C9CFF]/15 border border-[#7C9CFF]/40 text-[#7C9CFF] hover:bg-[#7C9CFF]/25 text-xs font-medium disabled:opacity-40"
                >
                  Open Destination in Editor
                </button>
              </div>

              <button
                type="button"
                disabled={!sourceFolder || !destinationFolder || isRunningOrPaused}
                onClick={handleVerifyAll}
                className="px-2.5 py-1.5 rounded bg-[var(--tf-surface-2)] hover:opacity-85 border border-[var(--tf-border)] text-xs flex items-center gap-1.5 disabled:opacity-40"
              >
                <FileCheck2 className="w-3.5 h-3.5 text-[#10B981]" />
                Verify Destination
              </button>
            </div>

            {selectedEditor?.setupInstructions && (
              <div className="text-[11px] text-[#FBBF24] bg-[#FBBF24]/10 border border-[#FBBF24]/25 rounded px-2.5 py-1.5 flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{selectedEditor.setupInstructions}</span>
              </div>
            )}

            {(settings.editorKind === 'vscode' || settings.editorKind === 'insiders') &&
              !bridgeState?.connected && (
                <div className="text-[11px] text-[#7C9CFF] bg-[#7C9CFF]/10 border border-[#7C9CFF]/25 rounded px-2.5 py-1.5 flex items-center gap-2">
                  <Unplug className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Target folder VS Code is <strong>Disconnected</strong>. Click{' '}
                    <strong>Start Typing (F6)</strong> to auto-launch VS Code and start typing, or
                    click <strong>Open Destination in Editor</strong> first.
                  </span>
                </div>
              )}

            {/* Explicit Confirmation */}
            <label className="flex items-center gap-2 text-xs text-[var(--tf-text)] cursor-pointer">
              <input
                type="checkbox"
                checked={editorConfirmed}
                disabled={isRunningOrPaused}
                onChange={(e) => setEditorConfirmed(e.target.checked)}
                className="rounded border-[var(--tf-border)] bg-[var(--tf-bg)] accent-[var(--tf-accent)]"
              />
              <span>
                I confirm the target editor window is open to the destination folder and ready for
                simulated keyboard input.
              </span>
            </label>

            {/* Primary Controls */}
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#303440]">
              {!isRunningOrPaused ? (
                <button
                  type="button"
                  onClick={() => handleStart(recoveredSession)}
                  disabled={!editorConfirmed || includedFiles.length === 0 || !destinationFolder}
                  className="px-4 py-1.5 rounded bg-[#7C9CFF] text-[#111318] font-semibold text-xs flex items-center gap-1.5 hover:opacity-90 disabled:opacity-40"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {recoveredSession ? 'Resume Saved Session (F6)' : 'Start Typing (F6)'}
                </button>
              ) : isPausedState ? (
                <button
                  type="button"
                  onClick={() => window.typeflow.resumeTyping()}
                  className="px-4 py-1.5 rounded bg-[#34D399] text-[#111318] font-semibold text-xs flex items-center gap-1.5 hover:opacity-90"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Resume (F7)
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => window.typeflow.pauseTyping()}
                  className="px-4 py-1.5 rounded bg-[#FBBF24] text-[#111318] font-semibold text-xs flex items-center gap-1.5 hover:opacity-90"
                >
                  <Pause className="w-3.5 h-3.5 fill-current" />
                  Pause (F7)
                </button>
              )}

              <button
                type="button"
                disabled={!isRunningOrPaused}
                onClick={() => window.typeflow.stopTyping()}
                className="px-3 py-1.5 rounded bg-[#262B36] hover:bg-[#303440] border border-[#303440] text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </button>

              <button
                type="button"
                disabled={!isRunningOrPaused}
                onClick={() => window.typeflow.emergencyStop()}
                className="px-3 py-1.5 rounded bg-[#F87171]/15 hover:bg-[#F87171]/25 border border-[#F87171]/40 text-[#F87171] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 ml-auto"
              >
                <OctagonAlert className="w-3.5 h-3.5" />
                Emergency Stop (F8)
              </button>
            </div>
          </section>

          {/* Conflicts or Verification Alerts */}
          {conflicts.length > 0 && (
            <div className="bg-[#F87171]/10 border border-[#F87171]/30 rounded-lg p-3 text-xs flex items-start justify-between gap-3 shrink-0">
              <div className="flex items-start gap-2 text-[#F87171]">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">
                    {conflicts.length} destination file(s) already exist
                  </p>
                  <p className="text-[#FCA5A5] text-[11px]">
                    TypeFlow will not overwrite existing files without approval (e.g.{' '}
                    {conflicts[0].relativePath}).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSettings((s) => ({ ...s, allowOverwriteExisting: true }));
                  setConflicts([]);
                }}
                className="px-2.5 py-1 rounded bg-[#F87171] text-[#111318] font-medium shrink-0"
              >
                Allow Overwrite
              </button>
            </div>
          )}

          {verification && (
            <div className="bg-[#1B1E26] border border-[#303440] rounded-lg p-3 text-xs flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                {verification.mismatched.length === 0 && verification.missing.length === 0 ? (
                  <ShieldCheck className="w-4 h-4 text-[#34D399]" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-[#FBBF24]" />
                )}
                <span>
                  Verification: <strong>{verification.matched}</strong>/{verification.totalChecked}{' '}
                  exact match · {verification.mismatched.length} mismatched ·{' '}
                  {verification.missing.length} missing
                </span>
              </div>
              <button
                type="button"
                onClick={() => setVerification(null)}
                className="text-[#9CA3AF] hover:text-[#F5F5F5]"
              >
                Close
              </button>
            </div>
          )}

          {progress.errorMessage && (
            <div className="bg-[#F87171]/10 border border-[#F87171]/30 rounded-lg p-3 text-xs flex items-center gap-2 text-[#EF4444] shrink-0">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{progress.errorMessage}</span>
            </div>
          )}

          {/* Live Dashboard Metrics */}
          <section className="bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-lg p-3.5 space-y-3 shrink-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-[var(--tf-muted)]">Status:</span>
                <span className="px-2 py-0.5 rounded bg-[var(--tf-bg)] border border-[var(--tf-border)] text-xs font-medium text-[var(--tf-accent)] uppercase tracking-wide">
                  {progress.status.replace(/_/g, ' ')}
                </span>
                {progress.currentFileRelativePath && (
                  <span className="text-xs text-[var(--tf-text)] truncate max-w-[280px]">
                    {progress.currentFileRelativePath}
                  </span>
                )}
              </div>
              <span className="text-sm font-semibold tabular-nums text-[var(--tf-text)]">
                {progress.progressPercent.toFixed(1)}%
              </span>
            </div>

            {/* Progress Bar */}
            <div className="w-full h-2 bg-[var(--tf-bg)] rounded-full overflow-hidden border border-[var(--tf-border)]">
              <div
                className="h-full bg-[var(--tf-accent)] transition-all duration-200"
                style={{ width: `${Math.min(100, progress.progressPercent)}%` }}
              />
            </div>

            {/* Stat Grid */}
            <div className="grid grid-cols-4 gap-2.5 pt-1">
              <div className="bg-[var(--tf-bg)] border border-[var(--tf-border)] rounded p-2.5">
                <div className="text-[11px] text-[var(--tf-muted)] flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 text-[#10B981]" /> Files
                </div>
                <div className="text-sm font-semibold tabular-nums mt-0.5">
                  {progress.completedFiles} / {progress.totalFiles || includedFiles.length}
                </div>
              </div>

              <div className="bg-[var(--tf-bg)] border border-[var(--tf-border)] rounded p-2.5">
                <div className="text-[11px] text-[var(--tf-muted)] flex items-center gap-1">
                  <Keyboard className="w-3 h-3 text-[var(--tf-accent)]" /> Characters
                </div>
                <div className="text-sm font-semibold tabular-nums mt-0.5">
                  {progress.charactersTyped.toLocaleString()} /{' '}
                  {(progress.totalCharacters || totalIncludedChars).toLocaleString()}
                </div>
              </div>

              <div className="bg-[var(--tf-bg)] border border-[var(--tf-border)] rounded p-2.5">
                <div className="text-[11px] text-[var(--tf-muted)] flex items-center gap-1">
                  <Gauge className="w-3 h-3 text-[var(--tf-accent)]" /> Speed
                </div>
                <div className="text-sm font-semibold tabular-nums mt-0.5">
                  {progress.currentCpm || settings.charsPerMinute} CPM
                </div>
              </div>

              <div className="bg-[var(--tf-bg)] border border-[var(--tf-border)] rounded p-2.5">
                <div className="text-[11px] text-[var(--tf-muted)] flex items-center gap-1">
                  <Clock className="w-3 h-3 text-[var(--tf-muted)]" /> Elapsed / ETA
                </div>
                <div className="text-xs font-semibold tabular-nums mt-1">
                  {formatDuration(progress.elapsedMs)} /{' '}
                  {formatDuration(progress.estimatedRemainingMs)}
                </div>
              </div>
            </div>
          </section>

          {/* Bottom Tabs: Execution Logs / Typing Settings */}
          <section className="flex-1 bg-[var(--tf-surface)] border border-[var(--tf-border)] rounded-lg flex flex-col overflow-hidden">
            <div className="px-3.5 border-b border-[var(--tf-border)] flex items-center justify-between shrink-0">
              <div className="flex gap-4">
                <button
                  type="button"
                  onClick={() => setActiveTab('logs')}
                  className={`py-2.5 text-xs font-medium border-b-2 flex items-center gap-1.5 ${
                    activeTab === 'logs'
                      ? 'border-[var(--tf-accent)] text-[var(--tf-text)]'
                      : 'border-transparent text-[var(--tf-muted)] hover:text-[var(--tf-text)]'
                  }`}
                >
                  <Terminal className="w-3.5 h-3.5" />
                  Execution Log ({logs.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('settings')}
                  className={`py-2.5 text-xs font-medium border-b-2 flex items-center gap-1.5 ${
                    activeTab === 'settings'
                      ? 'border-[var(--tf-accent)] text-[var(--tf-text)]'
                      : 'border-transparent text-[var(--tf-muted)] hover:text-[var(--tf-text)]'
                  }`}
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  Typing Engine Settings
                </button>
              </div>

              {progress.activeWindowTitle && (
                <span className="text-[11px] text-[var(--tf-muted)] truncate max-w-[260px]">
                  Foreground: {progress.activeWindowTitle}
                </span>
              )}
            </div>

            {activeTab === 'logs' ? (
              <div className="flex-1 overflow-y-auto p-3 space-y-1.5 font-mono text-[11px]">
                {logs.length === 0 ? (
                  <div className="text-[var(--tf-muted)] text-center py-6">
                    No execution events yet.
                  </div>
                ) : (
                  logs.map((log) => (
                    <div key={log.id} className="flex items-start gap-2">
                      <span className="text-[var(--tf-muted)] shrink-0">
                        {new Date(log.timestamp).toLocaleTimeString()}
                      </span>
                      <span
                        className={`shrink-0 uppercase w-14 ${
                          log.level === 'error'
                            ? 'text-[#EF4444]'
                            : log.level === 'warn'
                            ? 'text-[#D97706]'
                            : log.level === 'success'
                            ? 'text-[#10B981]'
                            : 'text-[var(--tf-accent)]'
                        }`}
                      >
                        [{log.level}]
                      </span>
                      <span className="text-[var(--tf-text)] break-all">{log.message}</span>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-4 grid grid-cols-2 gap-4 text-xs">
                <div className="col-span-2 flex flex-wrap items-center gap-2 pb-2 border-b border-[var(--tf-border)]">
                  <span className="text-[var(--tf-muted)] mr-1">Speed Presets (Live):</span>
                  {[
                    { label: 'Normal (360 CPM)', cpm: 360, lb: 120, bf: 400 },
                    { label: 'Fast (900 CPM)', cpm: 900, lb: 60, bf: 250 },
                    { label: 'Ultra (1800 CPM)', cpm: 1800, lb: 30, bf: 150 },
                    { label: 'Turbo (3600 CPM)', cpm: 3600, lb: 15, bf: 80 },
                  ].map((preset) => (
                    <button
                      key={preset.cpm}
                      type="button"
                      onClick={() =>
                        setSettings((s) => ({
                          ...s,
                          useCpmForDelay: true,
                          charsPerMinute: preset.cpm,
                          lineBreakDelayMs: preset.lb,
                          betweenFilesDelayMs: preset.bf,
                        }))
                      }
                      className={`px-2.5 py-1 rounded border text-[11px] font-medium ${
                        settings.useCpmForDelay && settings.charsPerMinute === preset.cpm
                          ? 'bg-[var(--tf-accent)]/20 border-[var(--tf-accent)] text-[var(--tf-accent)]'
                          : 'bg-[var(--tf-bg)] border-[var(--tf-border)] text-[var(--tf-text)] hover:border-[var(--tf-accent)]/50'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div>
                  <label className="text-[var(--tf-muted)] block mb-1">
                    Characters Per Minute (CPM)
                  </label>
                  <input
                    type="number"
                    min={30}
                    max={12000}
                    value={settings.charsPerMinute}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        charsPerMinute: Number(e.target.value) || 900,
                      }))
                    }
                    className="w-full bg-[var(--tf-bg)] border border-[var(--tf-border)] rounded px-2.5 py-1.5 text-[var(--tf-text)]"
                  />
                </div>

                <div>
                  <label className="text-[var(--tf-muted)] block mb-1">
                    Fixed Char Delay (ms)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    value={settings.charDelayMs}
                    disabled={settings.useCpmForDelay}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        charDelayMs: Number(e.target.value) || 60,
                      }))
                    }
                    className="w-full bg-[var(--tf-bg)] border border-[var(--tf-border)] rounded px-2.5 py-1.5 text-[var(--tf-text)] disabled:opacity-40"
                  />
                </div>

                <div>
                  <label className="text-[var(--tf-muted)] block mb-1">
                    Line-Break Delay (ms)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={5000}
                    value={settings.lineBreakDelayMs}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        lineBreakDelayMs: Number(e.target.value) || 60,
                      }))
                    }
                    className="w-full bg-[var(--tf-bg)] border border-[var(--tf-border)] rounded px-2.5 py-1.5 text-[var(--tf-text)]"
                  />
                </div>

                <div>
                  <label className="text-[var(--tf-muted)] block mb-1">
                    Between Files Delay (ms)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={60000}
                    value={settings.betweenFilesDelayMs}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        betweenFilesDelayMs: Number(e.target.value) || 0,
                      }))
                    }
                    className="w-full bg-[var(--tf-bg)] border border-[var(--tf-border)] rounded px-2.5 py-1.5 text-[var(--tf-text)]"
                  />
                </div>

                <label className="flex items-center gap-2 col-span-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.useCpmForDelay}
                    onChange={(e) =>
                      setSettings((s) => ({ ...s, useCpmForDelay: e.target.checked }))
                    }
                    className="accent-[var(--tf-accent)]"
                  />
                  <span>Calculate delay from CPM</span>
                </label>

                <label className="flex items-center gap-2 col-span-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.pauseAfterEachFile}
                    onChange={(e) =>
                      setSettings((s) => ({ ...s, pauseAfterEachFile: e.target.checked }))
                    }
                    className="accent-[var(--tf-accent)]"
                  />
                  <span>Pause after each file</span>
                </label>

                <label className="flex items-center gap-2 col-span-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.useIsolatedProfile}
                    disabled={isRunningOrPaused}
                    onChange={(e) =>
                      setSettings((s) => ({ ...s, useIsolatedProfile: e.target.checked }))
                    }
                    className="accent-[var(--tf-accent)]"
                  />
                  <span>Isolated VS Code profile (recommended)</span>
                </label>

                <label className="flex items-center gap-2 col-span-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.verifyAfterCompletion}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        verifyAfterCompletion: e.target.checked,
                      }))
                    }
                    className="accent-[var(--tf-accent)]"
                  />
                  <span>Verify file content after completion</span>
                </label>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Footer: Support & WhatsApp Channel */}
      <footer className="h-9 px-5 border-t border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between text-[11px] text-[var(--tf-muted)] shrink-0">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <Phone className="w-3 h-3 text-[var(--tf-accent)]" />
            Support: <strong className="text-[var(--tf-text)]">{SUPPORT_PHONE}</strong>
          </span>
          <button
            type="button"
            onClick={() => void window.typeflow.openExternal(WHATSAPP_CHANNEL_URL)}
            className="flex items-center gap-1.5 text-[#10B981] hover:underline font-medium"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            Join WhatsApp Channel
            <ExternalLink className="w-3 h-3" />
          </button>
        </div>
        <span>TypeFlow v1.0.0 · Windows Desktop</span>
      </footer>
    </div>
  );
}
