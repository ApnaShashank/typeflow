import net from 'net';
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { EventEmitter } from 'events';

const DISCOVERY_FILE = path.join(os.tmpdir(), 'typeflow-bridge.json');

export interface BridgeEditorState {
  connected: boolean;
  pid: number | null;
  appName: string | null;
  focused: boolean;
  workspaceFolders: string[];
  activeFilePath: string | null;
  cursorLine: number;
  cursorCharacter: number;
  textLength: number;
}

interface ClientInfo {
  socket: net.Socket;
  buffer: string;
  authenticated: boolean;
  pid: number | null;
  appName: string | null;
  focused: boolean;
  workspaceFolders: string[];
  activeFilePath: string | null;
  cursorLine: number;
  cursorCharacter: number;
  textLength: number;
}

interface PendingRequest {
  socket: net.Socket;
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

function normalizePath(p: string): string {
  return path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();
}

export class VSCodeBridgeServer extends EventEmitter {
  private server: net.Server | null = null;
  private clients = new Map<net.Socket, ClientInfo>();
  private targetWorkspace: string | null = null;
  private token: string = crypto.randomBytes(16).toString('hex');
  private port: number = 0;
  private pending = new Map<string, PendingRequest>();
  private lastEmittedConnected = false;

  public start(): Promise<number> {
    return new Promise((resolve, reject) => {
      if (this.server) {
        resolve(this.port);
        return;
      }

      const srv = net.createServer((socket) => {
        this.handleConnection(socket);
      });

      srv.on('error', (err) => {
        reject(err);
      });

      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        if (!addr || typeof addr === 'string') {
          reject(new Error('Failed to bind TypeFlow VS Code bridge server'));
          return;
        }
        this.server = srv;
        this.port = addr.port;
        this.writeDiscoveryFile();
        resolve(this.port);
      });
    });
  }

  public stop(): void {
    for (const [, req] of this.pending) {
      clearTimeout(req.timer);
      req.reject(new Error('Bridge server stopped'));
    }
    this.pending.clear();

    for (const [sock] of this.clients) {
      sock.destroy();
    }
    this.clients.clear();

    if (this.server) {
      this.server.close();
      this.server = null;
    }
    this.removeDiscoveryFile();
    this.emitStateUpdate();
  }

  public setTargetWorkspace(workspaceFolder: string | null): void {
    this.targetWorkspace = workspaceFolder ? normalizePath(workspaceFolder) : null;
    this.emitStateUpdate();
  }

  private getActiveClient(): ClientInfo | null {
    const authed = Array.from(this.clients.values()).filter(
      (c) => c.authenticated && !c.socket.destroyed
    );
    if (authed.length === 0) return null;

    if (this.targetWorkspace) {
      const exactMatch = authed.find((c) =>
        c.workspaceFolders.some((wf) => normalizePath(wf) === this.targetWorkspace)
      );
      if (exactMatch) return exactMatch;
      // Fallback: only return a client if targetWorkspace isn't matched?
      // Wait: if multiple VS Code windows are open and none matches targetWorkspace,
      // returning the wrong window would type into the wrong project!
      // However, when no targetWorkspace is set (UI idle), return any focused or first client.
      return null;
    }

    return authed.find((c) => c.focused) || authed[0];
  }

  public getState(): BridgeEditorState {
    const client = this.getActiveClient();
    if (!client) {
      // Check if any client is connected even if workspace doesn't match yet
      const anyAuthed = Array.from(this.clients.values()).find(
        (c) => c.authenticated && !c.socket.destroyed
      );
      if (!this.targetWorkspace && anyAuthed) {
        return {
          connected: true,
          pid: anyAuthed.pid,
          appName: anyAuthed.appName,
          focused: anyAuthed.focused,
          workspaceFolders: anyAuthed.workspaceFolders,
          activeFilePath: anyAuthed.activeFilePath,
          cursorLine: anyAuthed.cursorLine,
          cursorCharacter: anyAuthed.cursorCharacter,
          textLength: anyAuthed.textLength,
        };
      }
      return {
        connected: false,
        pid: null,
        appName: null,
        focused: false,
        workspaceFolders: [],
        activeFilePath: null,
        cursorLine: 0,
        cursorCharacter: 0,
        textLength: 0,
      };
    }

    return {
      connected: true,
      pid: client.pid,
      appName: client.appName,
      focused: client.focused,
      workspaceFolders: client.workspaceFolders,
      activeFilePath: client.activeFilePath,
      cursorLine: client.cursorLine,
      cursorCharacter: client.cursorCharacter,
      textLength: client.textLength,
    };
  }

  public isConnected(): boolean {
    return this.getActiveClient() !== null;
  }

  private emitStateUpdate(): void {
    const state = this.getState();
    this.emit('stateChanged', state);
    if (this.lastEmittedConnected !== state.connected) {
      this.lastEmittedConnected = state.connected;
      this.emit('connectionChanged', state.connected);
    }
  }

  private writeDiscoveryFile(): void {
    const payload = {
      port: this.port,
      token: this.token,
      pid: process.pid,
      startedAt: new Date().toISOString(),
    };
    fs.writeFileSync(DISCOVERY_FILE, JSON.stringify(payload, null, 2), 'utf8');
  }

  private removeDiscoveryFile(): void {
    try {
      if (fs.existsSync(DISCOVERY_FILE)) {
        fs.unlinkSync(DISCOVERY_FILE);
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  private handleConnection(socket: net.Socket): void {
    const info: ClientInfo = {
      socket,
      buffer: '',
      authenticated: false,
      pid: null,
      appName: null,
      focused: false,
      workspaceFolders: [],
      activeFilePath: null,
      cursorLine: 0,
      cursorCharacter: 0,
      textLength: 0,
    };

    this.clients.set(socket, info);

    socket.on('data', (chunk) => {
      info.buffer += chunk.toString('utf8');
      let idx: number;
      while ((idx = info.buffer.indexOf('\n')) !== -1) {
        const line = info.buffer.slice(0, idx).trim();
        info.buffer = info.buffer.slice(idx + 1);
        if (!line) continue;
        this.handleMessage(info, line);
      }
    });

    const onDisconnect = () => {
      this.clients.delete(socket);
      for (const [id, req] of this.pending.entries()) {
        if (req.socket === socket) {
          clearTimeout(req.timer);
          this.pending.delete(id);
          req.reject(new Error('VS Code bridge disconnected'));
        }
      }
      this.emitStateUpdate();
    };

    socket.on('close', onDisconnect);
    socket.on('error', onDisconnect);
  }

  private handleMessage(info: ClientInfo, rawLine: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(rawLine) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'hello') {
      if (msg.token !== this.token) {
        info.socket.destroy();
        this.clients.delete(info.socket);
        return;
      }
      info.authenticated = true;
      const active = (msg.activeEditor as Record<string, unknown> | null) || null;
      info.pid = typeof msg.pid === 'number' ? msg.pid : null;
      info.appName = typeof msg.appName === 'string' ? msg.appName : null;
      info.focused = Boolean(msg.focused);
      info.workspaceFolders = Array.isArray(msg.workspaceFolders)
        ? (msg.workspaceFolders as string[])
        : [];
      info.activeFilePath = active && typeof active.filePath === 'string' ? active.filePath : null;
      info.cursorLine = active && typeof active.cursorLine === 'number' ? active.cursorLine : 0;
      info.cursorCharacter =
        active && typeof active.cursorCharacter === 'number' ? active.cursorCharacter : 0;
      info.textLength = active && typeof active.textLength === 'number' ? active.textLength : 0;

      this.emitStateUpdate();
      return;
    }

    if (!info.authenticated) return;

    if (msg.type === 'focusChanged') {
      const active = (msg.activeEditor as Record<string, unknown> | null) || null;
      info.focused = Boolean(msg.focused);
      info.activeFilePath = active && typeof active.filePath === 'string' ? active.filePath : null;

      const activeClient = this.getActiveClient();
      if (activeClient && activeClient.socket === info.socket) {
        this.emit('focusChanged', info.focused);
      }
      this.emitStateUpdate();
      return;
    }

    if (msg.type === 'state') {
      const active = (msg.activeEditor as Record<string, unknown> | null) || null;
      if (typeof msg.pid === 'number') info.pid = msg.pid;
      if (typeof msg.appName === 'string') info.appName = msg.appName;
      if (typeof msg.focused === 'boolean') info.focused = msg.focused;
      if (Array.isArray(msg.workspaceFolders)) {
        info.workspaceFolders = msg.workspaceFolders as string[];
      }
      info.activeFilePath = active && typeof active.filePath === 'string' ? active.filePath : null;
      info.cursorLine = active && typeof active.cursorLine === 'number' ? active.cursorLine : 0;
      info.cursorCharacter =
        active && typeof active.cursorCharacter === 'number' ? active.cursorCharacter : 0;
      info.textLength = active && typeof active.textLength === 'number' ? active.textLength : 0;

      this.emitStateUpdate();
      return;
    }

    if (msg.type === 'response' && typeof msg.id === 'string') {
      const req = this.pending.get(msg.id);
      if (!req) return;
      this.pending.delete(msg.id);
      clearTimeout(req.timer);
      if (msg.ok) {
        req.resolve(msg.data);
      } else {
        req.reject(new Error(typeof msg.error === 'string' ? msg.error : 'Command failed'));
      }
    }
  }

  public sendCommand<T = unknown>(
    command: string,
    payload?: Record<string, unknown>,
    timeoutMs = 8000
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const client = this.getActiveClient();
      if (!client || client.socket.destroyed) {
        reject(new Error('Target VS Code window bridge is disconnected.'));
        return;
      }

      const id = crypto.randomUUID();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`VS Code bridge command "${command}" timed out.`));
      }, timeoutMs);

      this.pending.set(id, {
        socket: client.socket,
        resolve: (data) => resolve(data as T),
        reject,
        timer,
      });

      const line = JSON.stringify({ type: 'command', id, command, payload }) + '\n';
      client.socket.write(line, (err) => {
        if (err) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(err);
        }
      });
    });
  }

  public async openFile(filePath: string): Promise<{
    filePath: string;
    focused: boolean;
    textLength: number;
  }> {
    return this.sendCommand('openFile', { filePath });
  }

  public async moveCursorToStart(): Promise<void> {
    await this.sendCommand('moveCursorToStart');
  }

  public async saveActiveFile(): Promise<{ saved: boolean; filePath: string; textLength: number }> {
    return this.sendCommand('saveActiveFile');
  }

  public async ping(): Promise<unknown> {
    return this.sendCommand('ping', undefined, 3000);
  }
}
