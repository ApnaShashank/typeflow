import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { EventEmitter } from 'events';
import chokidar, { type FSWatcher } from 'chokidar';
import type {
  EngineStatus,
  FileExecutionStatus,
  LogEntry,
  PersistedSession,
  ProjectNode,
  TypingSettings,
} from './types';
import { computeFirstDiffIndex, tokenizeTextForTyping } from './textUtils';
import {
  focusEditorWindow,
  getForegroundWindowInfo,
  isEditorWindowTitle,
  sendKeyCombo,
  typeCharacter,
  VK_CONTROL,
  VK_HOME,
  VK_S,
} from './win32Keyboard';
import type { VSCodeBridgeServer } from './vscodeBridge';
import type { SessionStore } from './sessionStore';

function normalizeWinPath(p: string | null | undefined): string {
  if (!p) return '';
  return path.resolve(p).toLowerCase();
}

export class TypingEngine extends EventEmitter {
  private status: EngineStatus = 'idle';
  private sourceFolder = '';
  private destinationFolder = '';
  private files: ProjectNode[] = [];
  private settings!: TypingSettings;

  private completedSet = new Set<string>();
  private failedMap = new Map<string, string>();
  private currentFileIndex = 0;
  private currentFileRelativePath: string | null = null;
  private currentFileTotalChars = 0;
  private currentFileCharsTyped = 0;
  private totalCharacters = 0;
  private charactersTyped = 0;

  private activeElapsedMs = 0;
  private lastTickAt: number | null = null;
  private lastSavedAt: string | null = null;
  private errorMessage: string | null = null;
  private activeWindowTitle = '';

  private pauseRequested = false;
  private stopRequested = false;
  private emergencyStopRequested = false;
  private isPreparingFile = false;
  private resumeResolvers: Array<() => void> = [];
  private watcher: FSWatcher | null = null;
  private focusMonitorTimer: NodeJS.Timeout | null = null;
  private progressTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly bridge: VSCodeBridgeServer,
    private readonly sessionStore: SessionStore
  ) {
    super();

    this.bridge.on('focusChanged', (focused: boolean) => {
      if (this.status === 'running' && !this.isPreparingFile && !focused) {
        this.triggerFocusLossPause('VS Code window lost focus');
      }
    });
  }

  public getStatus(): EngineStatus {
    return this.status;
  }

  public updateSettings(nextSettings: TypingSettings): void {
    this.settings = { ...nextSettings };
    if (this.status === 'running' || this.status === 'paused' || this.status === 'paused_focus_loss' || this.status === 'paused_file_complete') {
      this.log(
        'info',
        `Live settings updated: ${
          nextSettings.useCpmForDelay
            ? `${nextSettings.charsPerMinute} CPM`
            : `${nextSettings.charDelayMs}ms/char`
        }, line-break ${nextSettings.lineBreakDelayMs}ms, between-files ${nextSettings.betweenFilesDelayMs}ms.`
      );
      this.emitProgress();
    }
  }

  private log(level: LogEntry['level'], message: string, file?: string): void {
    const entry: LogEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level,
      message,
      file,
    };
    this.emit('log', entry);
  }

  private setStatus(next: EngineStatus, errorMsg: string | null = null): void {
    this.status = next;
    this.errorMessage = errorMsg;
    if (next === 'running') {
      this.lastTickAt = Date.now();
    } else if (this.lastTickAt !== null) {
      this.activeElapsedMs += Date.now() - this.lastTickAt;
      this.lastTickAt = null;
    }
    this.emitProgress();
  }

  private emitFileStatus(
    relativePath: string,
    status: FileExecutionStatus,
    errorMessage?: string,
    verified?: boolean
  ): void {
    this.emit('fileStatus', { relativePath, status, errorMessage, verified });
  }

  public getSnapshot() {
    const liveElapsed =
      this.activeElapsedMs + (this.lastTickAt !== null ? Date.now() - this.lastTickAt : 0);
    const progressPercent =
      this.totalCharacters > 0
        ? Math.min(100, (this.charactersTyped / this.totalCharacters) * 100)
        : 0;
    const elapsedMinutes = liveElapsed / 60000;
    const currentCpm =
      elapsedMinutes > 0.01 ? Math.round(this.charactersTyped / elapsedMinutes) : 0;
    const remainingChars = Math.max(0, this.totalCharacters - this.charactersTyped);
    const effectiveCpm =
      currentCpm > 10 ? currentCpm : Math.max(1, this.settings?.charsPerMinute || 300);
    const estimatedRemainingMs =
      this.status === 'completed'
        ? 0
        : Math.round((remainingChars / effectiveCpm) * 60000);

    return {
      status: this.status,
      sourceFolder: this.sourceFolder,
      destinationFolder: this.destinationFolder,
      totalFiles: this.files.length,
      completedFiles: this.completedSet.size,
      failedFiles: this.failedMap.size,
      currentFileRelativePath: this.currentFileRelativePath,
      currentFileIndex: this.currentFileIndex,
      totalCharacters: this.totalCharacters,
      charactersTyped: this.charactersTyped,
      currentFileTotalChars: this.currentFileTotalChars,
      currentFileCharsTyped: this.currentFileCharsTyped,
      progressPercent,
      elapsedMs: liveElapsed,
      estimatedRemainingMs,
      currentCpm,
      activeWindowTitle: this.activeWindowTitle,
      errorMessage: this.errorMessage,
      lastSavedAt: this.lastSavedAt,
    };
  }

  private emitProgress(): void {
    this.emit('progress', this.getSnapshot());
  }

  private persistSession(wasInterrupted: boolean): void {
    const now = new Date().toISOString();
    this.lastSavedAt = now;
    const session: PersistedSession = {
      version: 1,
      savedAt: now,
      sourceFolder: this.sourceFolder,
      destinationFolder: this.destinationFolder,
      settings: this.settings,
      excludedPaths: [],
      completedFiles: Array.from(this.completedSet),
      failedFiles: Object.fromEntries(this.failedMap.entries()),
      currentFileRelativePath: this.currentFileRelativePath,
      currentFileCharOffset: this.currentFileCharsTyped,
      charactersTyped: this.charactersTyped,
      elapsedMs:
        this.activeElapsedMs + (this.lastTickAt !== null ? Date.now() - this.lastTickAt : 0),
      wasInterrupted,
    };
    this.sessionStore.save(session);
  }

  public async start(params: {
    sourceFolder: string;
    destinationFolder: string;
    files: ProjectNode[];
    settings: TypingSettings;
    resumeFromSession?: PersistedSession | null;
  }): Promise<void> {
    if (this.status === 'running' || this.status === 'paused') {
      throw new Error('Typing engine is already active.');
    }

    this.sourceFolder = params.sourceFolder;
    this.destinationFolder = params.destinationFolder;
    this.files = params.files;
    this.settings = params.settings;

    this.completedSet = new Set(params.resumeFromSession?.completedFiles || []);
    this.failedMap = new Map(Object.entries(params.resumeFromSession?.failedFiles || {}));
    this.totalCharacters = this.files.reduce((sum, f) => sum + f.charCount, 0);
    this.charactersTyped = params.resumeFromSession?.charactersTyped || 0;
    this.activeElapsedMs = params.resumeFromSession?.elapsedMs || 0;
    this.currentFileIndex = 0;
    this.currentFileRelativePath = null;
    this.currentFileTotalChars = 0;
    this.currentFileCharsTyped = 0;
    this.pauseRequested = false;
    this.stopRequested = false;
    this.emergencyStopRequested = false;

    this.startWatcher();
    this.startTimers();
    this.isPreparingFile = true;
    this.bridge.setTargetWorkspace(this.destinationFolder);
    this.setStatus('running');
    this.log('info', `Started TypeFlow session (${this.files.length} files, ${this.totalCharacters} characters).`);

    // Automatically bring the target editor window to the foreground
    focusEditorWindow(this.settings.editorKind, path.basename(this.destinationFolder));
    await this.interruptibleSleep(400);

    try {
      await this.runLoop(params.resumeFromSession || null);
    } finally {
      this.stopTimers();
      await this.stopWatcher();
    }
  }

  public pause(): void {
    if (this.status === 'running') {
      this.pauseRequested = true;
      this.setStatus('paused');
      this.persistSession(true);
      this.log('warn', 'Typing paused by user.');
    }
  }

  public async resume(): Promise<void> {
    if (
      this.status === 'paused' ||
      this.status === 'paused_focus_loss' ||
      this.status === 'paused_file_complete'
    ) {
      // Bring editor window to foreground if user clicked Resume in TypeFlow
      let fg = getForegroundWindowInfo();
      if (!isEditorWindowTitle(fg.title, this.settings.editorKind)) {
        focusEditorWindow(this.settings.editorKind, path.basename(this.destinationFolder));
        await new Promise((r) => setTimeout(r, 300));
        fg = getForegroundWindowInfo();
      }
      this.activeWindowTitle = fg.title;
      if (!isEditorWindowTitle(fg.title, this.settings.editorKind)) {
        this.log(
          'warn',
          `Cannot resume yet: active window is "${fg.title || 'Unknown'}". Focus ${this.settings.editorKind} first.`
        );
        this.emitProgress();
        return;
      }

      this.pauseRequested = false;
      this.setStatus('running');
      this.log('info', 'Typing resumed.');
      const resolvers = this.resumeResolvers.splice(0);
      for (const r of resolvers) r();
    }
  }

  public stop(): void {
    if (this.status === 'idle' || this.status === 'stopped' || this.status === 'completed') {
      return;
    }
    this.stopRequested = true;
    this.pauseRequested = false;
    this.setStatus('stopping');
    this.log('warn', 'Stop requested. Finishing current step and halting.');
    const resolvers = this.resumeResolvers.splice(0);
    for (const r of resolvers) r();
  }

  public emergencyStop(): void {
    this.emergencyStopRequested = true;
    this.stopRequested = true;
    this.pauseRequested = false;
    this.setStatus('emergency_stopped', 'Emergency Stop (F8) triggered.');
    this.persistSession(true);
    this.log('error', 'EMERGENCY STOP triggered! Typing halted immediately.');
    const resolvers = this.resumeResolvers.splice(0);
    for (const r of resolvers) r();
  }

  private triggerFocusLossPause(reason: string): void {
    if (this.status !== 'running') return;
    this.pauseRequested = true;
    this.setStatus('paused_focus_loss', reason);
    this.persistSession(true);
    this.log('warn', `Auto-paused: ${reason}`);
  }

  private async waitIfPaused(): Promise<boolean> {
    while (this.pauseRequested && !this.stopRequested && !this.emergencyStopRequested) {
      await new Promise<void>((resolve) => {
        this.resumeResolvers.push(resolve);
      });
    }
    return !this.stopRequested && !this.emergencyStopRequested;
  }

  private async interruptibleSleep(ms: number): Promise<boolean> {
    if (ms <= 0) return !this.stopRequested && !this.emergencyStopRequested;
    const step = 25;
    let remaining = ms;
    while (remaining > 0) {
      if (this.stopRequested || this.emergencyStopRequested) return false;
      if (this.pauseRequested) {
        const ok = await this.waitIfPaused();
        if (!ok) return false;
      }
      const chunk = Math.min(step, remaining);
      await new Promise((r) => setTimeout(r, chunk));
      remaining -= chunk;
    }
    return !this.stopRequested && !this.emergencyStopRequested;
  }

  private ensureTargetFocusOrPause(expectedDestPath: string): boolean {
    const fg = getForegroundWindowInfo();
    this.activeWindowTitle = fg.title;

    if (!isEditorWindowTitle(fg.title, this.settings.editorKind)) {
      this.triggerFocusLossPause(`Active window changed to "${fg.title || 'Unknown'}"`);
      return false;
    }

    if (this.bridge.isConnected()) {
      const bState = this.bridge.getState();
      if (!bState.focused) {
        this.triggerFocusLossPause('VS Code window is not focused');
        return false;
      }
      if (
        bState.activeFilePath &&
        normalizeWinPath(bState.activeFilePath) !== normalizeWinPath(expectedDestPath)
      ) {
        this.triggerFocusLossPause(
          `Active VS Code tab changed to "${path.basename(bState.activeFilePath)}"`
        );
        return false;
      }
    }

    return true;
  }

  private getCharDelay(token: string): number {
    if (token === '\n' || token === '\r\n' || token === '\r') {
      return Math.max(5, this.settings.lineBreakDelayMs);
    }
    if (this.settings.useCpmForDelay) {
      const cpm = Math.max(30, this.settings.charsPerMinute);
      return Math.max(1, Math.round(60000 / cpm));
    }
    return Math.max(1, this.settings.charDelayMs);
  }

  private async runLoop(resumeSession: PersistedSession | null): Promise<void> {
    for (let i = 0; i < this.files.length; i++) {
      if (this.stopRequested || this.emergencyStopRequested) break;

      const fileNode = this.files[i];
      this.currentFileIndex = i + 1;
      this.currentFileRelativePath = fileNode.relativePath;

      if (this.completedSet.has(fileNode.relativePath)) {
        this.emitFileStatus(fileNode.relativePath, 'completed', undefined, true);
        continue;
      }

      const destPath = path.join(this.destinationFolder, fileNode.relativePath);
      const destDir = path.dirname(destPath);

      this.isPreparingFile = true;
      this.emitFileStatus(fileNode.relativePath, 'creating');
      this.emitProgress();

      // 1. Create directory hierarchy
      if (!fs.existsSync(destDir)) {
        fs.mkdirSync(destDir, { recursive: true });
      }

      // 2. Check existing file safety
      const isResumingSameFile =
        resumeSession?.currentFileRelativePath === fileNode.relativePath &&
        (resumeSession?.currentFileCharOffset || 0) > 0;

      if (fs.existsSync(destPath) && !this.settings.allowOverwriteExisting && !isResumingSameFile) {
        const msg = `File "${fileNode.relativePath}" already exists in Destination Folder. Choose an empty Destination Folder or enable "Allow Overwrite" first.`;
        this.failedMap.set(fileNode.relativePath, msg);
        this.emitFileStatus(fileNode.relativePath, 'failed', msg);
        this.log('error', msg, fileNode.relativePath);
        this.setStatus('error', msg);
        this.persistSession(true);
        return;
      }

      // 3. Create empty file (unless resuming mid-file)
      if (!isResumingSameFile || !fs.existsSync(destPath)) {
        fs.writeFileSync(destPath, '', 'utf8');
      }

      // 4. Open file in VS Code and position cursor at start
      if (this.bridge.isConnected()) {
        try {
          this.log('info', `Opening ${fileNode.relativePath} in VS Code...`, fileNode.relativePath);
          await this.bridge.openFile(destPath);
          await this.bridge.moveCursorToStart();

          for (let attempt = 0; attempt < 3; attempt++) {
            focusEditorWindow(this.settings.editorKind, path.basename(this.destinationFolder));
            await this.interruptibleSleep(180);
            const fg = getForegroundWindowInfo();
            if (isEditorWindowTitle(fg.title, this.settings.editorKind)) {
              break;
            }
          }
        } catch (err) {
          const raw = err instanceof Error ? err.message : String(err);
          const msg = `Could not open "${fileNode.relativePath}" in VS Code (${raw}). Make sure VS Code is open and Connected.`;
          this.failedMap.set(fileNode.relativePath, msg);
          this.emitFileStatus(fileNode.relativePath, 'failed', msg);
          this.log('error', msg, fileNode.relativePath);
          this.setStatus('error', msg);
          this.persistSession(true);
          return;
        }
      } else if (this.settings.editorKind === 'vscode' || this.settings.editorKind === 'insiders') {
        const msg = 'VS Code is not connected. Click "Open Destination in Editor" and wait for Connected status.';
        this.failedMap.set(fileNode.relativePath, msg);
        this.emitFileStatus(fileNode.relativePath, 'failed', msg);
        this.log('error', msg, fileNode.relativePath);
        this.setStatus('error', msg);
        this.persistSession(true);
        return;
      } else {
        // Non-VS Code editor fallback: move cursor to start with Ctrl+Home
        sendKeyCombo([VK_CONTROL], VK_HOME);
        await this.interruptibleSleep(150);
      }

      // 5. Read source file and tokenize
      const sourceContent = fs.readFileSync(fileNode.absolutePath, 'utf8');
      const tokens = tokenizeTextForTyping(sourceContent);
      this.currentFileTotalChars = tokens.length;

      let startOffset = 0;
      if (isResumingSameFile && resumeSession) {
        startOffset = Math.min(tokens.length, resumeSession.currentFileCharOffset);
      }
      this.currentFileCharsTyped = startOffset;

      this.isPreparingFile = false;
      this.emitFileStatus(fileNode.relativePath, 'typing');
      this.log('info', `Typing ${fileNode.relativePath} (${tokens.length} chars)...`, fileNode.relativePath);

      // 6. Type character by character
      for (let c = startOffset; c < tokens.length; c++) {
        if (this.stopRequested || this.emergencyStopRequested) break;
        if (this.pauseRequested) {
          const ok = await this.waitIfPaused();
          if (!ok) break;
        }

        while (!this.ensureTargetFocusOrPause(destPath)) {
          const ok = await this.waitIfPaused();
          if (!ok) break;
        }
        if (this.stopRequested || this.emergencyStopRequested) break;

        try {
          typeCharacter(tokens[c]);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.failedMap.set(fileNode.relativePath, msg);
          this.emitFileStatus(fileNode.relativePath, 'failed', msg);
          this.log('error', `Keyboard input failed: ${msg}`, fileNode.relativePath);
          this.setStatus('error', msg);
          this.persistSession(true);
          return;
        }

        this.currentFileCharsTyped = c + 1;
        this.charactersTyped++;

        if (this.charactersTyped % 1000 === 0) {
          this.persistSession(true);
        }

        const delay = this.getCharDelay(tokens[c]);
        const ok = await this.interruptibleSleep(delay);
        if (!ok) break;
      }

      if (this.stopRequested || this.emergencyStopRequested) {
        break;
      }

      // 7. Save file
      if (this.bridge.isConnected()) {
        try {
          await this.bridge.saveActiveFile();
        } catch {
          if (this.settings.saveWithCtrlS) {
            sendKeyCombo([VK_CONTROL], VK_S);
          }
        }
      } else if (this.settings.saveWithCtrlS) {
        sendKeyCombo([VK_CONTROL], VK_S);
      }

      await this.interruptibleSleep(180);

      // 8. Verify file content against source
      let verified = true;
      if (this.settings.verifyAfterCompletion) {
        const destContent = fs.existsSync(destPath) ? fs.readFileSync(destPath, 'utf8') : '';
        if (destContent !== sourceContent) {
          const normSrc = sourceContent.replace(/\r\n/g, '\n');
          const normDst = destContent.replace(/\r\n/g, '\n');
          if (normSrc === normDst) {
            this.log(
              'warn',
              `Completed with line-ending difference (CRLF/LF): ${fileNode.relativePath}`,
              fileNode.relativePath
            );
          } else {
            verified = false;
            const diffIdx = computeFirstDiffIndex(normSrc, normDst);
            const msg = `Verification failed at index ${diffIdx} (source ${sourceContent.length} chars, dest ${destContent.length} chars).`;
            this.failedMap.set(fileNode.relativePath, msg);
            this.emitFileStatus(fileNode.relativePath, 'failed', msg, false);
            this.log('error', msg, fileNode.relativePath);
            this.setStatus('error', msg);
            this.persistSession(true);
            return;
          }
        }
      }

      this.completedSet.add(fileNode.relativePath);
      this.emitFileStatus(fileNode.relativePath, 'completed', undefined, verified);
      this.log('success', `Completed ${fileNode.relativePath}`, fileNode.relativePath);
      this.persistSession(true);

      // 9. Optional pause after each file or delay between files
      if (i < this.files.length - 1) {
        if (this.settings.pauseAfterEachFile) {
          this.pauseRequested = true;
          this.setStatus('paused_file_complete');
          this.log('info', `Paused after ${fileNode.relativePath}. Press Resume or F7 to continue.`);
          const ok = await this.waitIfPaused();
          if (!ok) break;
        } else if (this.settings.betweenFilesDelayMs > 0) {
          const ok = await this.interruptibleSleep(this.settings.betweenFilesDelayMs);
          if (!ok) break;
        }
      }
    }

    if (this.emergencyStopRequested) {
      this.setStatus('emergency_stopped', 'Emergency Stop (F8) triggered.');
      return;
    }

    if (this.stopRequested) {
      this.setStatus('stopped');
      this.persistSession(true);
      this.log('warn', 'Typing session stopped by user.');
      return;
    }

    this.currentFileRelativePath = null;
    this.setStatus('completed');
    this.sessionStore.clear();
    this.log('success', `All ${this.completedSet.size} files recreated and verified!`);
  }

  private startWatcher(): void {
    if (!this.destinationFolder || !fs.existsSync(this.destinationFolder)) return;
    this.watcher = chokidar.watch(this.destinationFolder, {
      ignoreInitial: true,
      persistent: true,
    });
    this.watcher.on('unlink', (filePath) => {
      if (this.status === 'running') {
        const rel = path.relative(this.destinationFolder, filePath).replace(/\\/g, '/');
        this.log('warn', `Destination file removed externally: ${rel}`, rel);
      }
    });
  }

  private async stopWatcher(): Promise<void> {
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
  }

  private startTimers(): void {
    this.progressTimer = setInterval(() => {
      this.emitProgress();
    }, 200);

    this.focusMonitorTimer = setInterval(() => {
      const fg = getForegroundWindowInfo();
      this.activeWindowTitle = fg.title;
      if (this.status === 'running' && !this.isPreparingFile && this.currentFileRelativePath) {
        const destPath = path.join(this.destinationFolder, this.currentFileRelativePath);
        this.ensureTargetFocusOrPause(destPath);
      }
    }, Math.max(100, this.settings.focusCheckIntervalMs || 250));
  }

  private stopTimers(): void {
    if (this.progressTimer) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
    if (this.focusMonitorTimer) {
      clearInterval(this.focusMonitorTimer);
      this.focusMonitorTimer = null;
    }
  }
}
