export type FileExecutionStatus =
  | 'pending'
  | 'creating'
  | 'typing'
  | 'completed'
  | 'failed'
  | 'skipped';

export type EngineStatus =
  | 'idle'
  | 'preparing'
  | 'awaiting_confirmation'
  | 'running'
  | 'paused'
  | 'paused_focus_loss'
  | 'paused_file_complete'
  | 'stopping'
  | 'stopped'
  | 'emergency_stopped'
  | 'completed'
  | 'error';

export type EditorKind = 'vscode' | 'antigravity' | 'cursor' | 'insiders' | 'custom';

export interface EditorDetectionResult {
  kind: EditorKind;
  name: string;
  cliCommand: string;
  executablePath: string | null;
  available: boolean;
  version?: string;
  setupInstructions?: string;
}

export interface ProjectNode {
  id: string;
  name: string;
  relativePath: string;
  absolutePath: string;
  type: 'directory' | 'file';
  included: boolean;
  excludedByDefault: boolean;
  sizeBytes: number;
  charCount: number;
  lineCount: number;
  isBinary: boolean;
  status: FileExecutionStatus;
  errorMessage?: string;
  verified?: boolean;
  children?: ProjectNode[];
}

export interface ScanResult {
  sourceRoot: string;
  tree: ProjectNode[];
  totalFiles: number;
  includedFiles: number;
  totalDirectories: number;
  totalCharacters: number;
  excludedDirectories: string[];
  binaryFilesSkipped: number;
}

export interface TypingSettings {
  charsPerMinute: number;
  charDelayMs: number;
  useCpmForDelay: boolean;
  lineBreakDelayMs: number;
  betweenFilesDelayMs: number;
  pauseAfterEachFile: boolean;
  editorKind: EditorKind;
  useIsolatedProfile: boolean;
  verifyAfterCompletion: boolean;
  allowOverwriteExisting: boolean;
  focusCheckIntervalMs: number;
  saveWithCtrlS: boolean;
  customEditorCommand: string;
}

export interface ProgressSnapshot {
  status: EngineStatus;
  sourceFolder: string;
  destinationFolder: string;
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  currentFileRelativePath: string | null;
  currentFileIndex: number;
  totalCharacters: number;
  charactersTyped: number;
  currentFileTotalChars: number;
  currentFileCharsTyped: number;
  progressPercent: number;
  elapsedMs: number;
  estimatedRemainingMs: number;
  currentCpm: number;
  activeWindowTitle: string;
  errorMessage: string | null;
  lastSavedAt: string | null;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
  file?: string;
}

export interface DestinationConflict {
  relativePath: string;
  destinationPath: string;
  existingSizeBytes: number;
}

export interface VerificationResult {
  totalChecked: number;
  matched: number;
  mismatched: Array<{
    relativePath: string;
    sourceLength: number;
    destLength: number;
    firstDiffIndex: number;
    reason: string;
  }>;
  missing: string[];
}

export interface PersistedSession {
  version: number;
  savedAt: string;
  sourceFolder: string;
  destinationFolder: string;
  settings: TypingSettings;
  excludedPaths: string[];
  completedFiles: string[];
  failedFiles: Record<string, string>;
  currentFileRelativePath: string | null;
  currentFileCharOffset: number;
  charactersTyped: number;
  elapsedMs: number;
  wasInterrupted: boolean;
}
