const vscode = require('vscode');
const net = require('net');
const fs = require('fs');
const path = require('path');
const os = require('os');

const DISCOVERY_FILE = path.join(os.tmpdir(), 'typeflow-bridge.json');

let socket = null;
let reconnectTimer = null;
let statusBarItem = null;
let isConnected = false;
let buffer = '';

function getWorkspaceFolders() {
  return (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath);
}

function getActiveEditorInfo() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return null;
  }
  const doc = editor.document;
  return {
    filePath: doc.uri.fsPath,
    languageId: doc.languageId,
    isDirty: doc.isDirty,
    lineCount: doc.lineCount,
    textLength: doc.getText().length,
    cursorLine: editor.selection.active.line,
    cursorCharacter: editor.selection.active.character,
  };
}

function send(msg) {
  if (socket && !socket.destroyed && isConnected) {
    try {
      socket.write(JSON.stringify(msg) + '\n');
    } catch {
      // Ignore write errors; close handler will clean up
    }
  }
}

function sendStateSnapshot() {
  send({
    type: 'state',
    pid: process.pid,
    appName: vscode.env.appName,
    focused: vscode.window.state.focused,
    workspaceFolders: getWorkspaceFolders(),
    activeEditor: getActiveEditorInfo(),
  });
}

function updateStatusBar(connected) {
  if (!statusBarItem) return;
  if (connected) {
    statusBarItem.text = '$(plug) TypeFlow: Connected';
    statusBarItem.tooltip = 'Connected to TypeFlow desktop app';
    statusBarItem.backgroundColor = undefined;
  } else {
    statusBarItem.text = '$(debug-disconnect) TypeFlow: Disconnected';
    statusBarItem.tooltip = 'Click to reconnect to TypeFlow';
    statusBarItem.backgroundColor = undefined;
  }
  statusBarItem.show();
}

async function handleCommand(msg) {
  const { id, command, payload } = msg;
  const reply = (ok, data = null, error = null) => {
    send({ type: 'response', id, ok, data, error });
  };

  try {
    switch (command) {
      case 'ping': {
        reply(true, {
          pid: process.pid,
          appName: vscode.env.appName,
          focused: vscode.window.state.focused,
          workspaceFolders: getWorkspaceFolders(),
          activeEditor: getActiveEditorInfo(),
        });
        break;
      }

      case 'openFile': {
        const targetPath = payload && payload.filePath;
        if (!targetPath) {
          reply(false, null, 'Missing filePath');
          return;
        }
        const uri = vscode.Uri.file(targetPath);
        const doc = await vscode.workspace.openTextDocument(uri);
        const editor = await vscode.window.showTextDocument(doc, {
          preview: false,
          preserveFocus: false,
          viewColumn: vscode.ViewColumn.One,
        });
        // Move cursor to beginning of file (line 0, char 0)
        const startPos = new vscode.Position(0, 0);
        editor.selection = new vscode.Selection(startPos, startPos);
        editor.revealRange(new vscode.Range(startPos, startPos));
        reply(true, {
          filePath: doc.uri.fsPath,
          focused: vscode.window.state.focused,
          textLength: doc.getText().length,
        });
        sendStateSnapshot();
        break;
      }

      case 'moveCursorToStart': {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
          reply(false, null, 'No active editor');
          return;
        }
        const startPos = new vscode.Position(0, 0);
        editor.selection = new vscode.Selection(startPos, startPos);
        editor.revealRange(new vscode.Range(startPos, startPos));
        reply(true, { cursorLine: 0, cursorCharacter: 0 });
        break;
      }

      case 'saveActiveFile': {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
          reply(false, null, 'No active editor');
          return;
        }
        const saved = await editor.document.save();
        reply(true, {
          saved,
          filePath: editor.document.uri.fsPath,
          textLength: editor.document.getText().length,
        });
        sendStateSnapshot();
        break;
      }

      case 'getEditorContent': {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
          reply(false, null, 'No active editor');
          return;
        }
        reply(true, {
          filePath: editor.document.uri.fsPath,
          textLength: editor.document.getText().length,
          isDirty: editor.document.isDirty,
        });
        break;
      }

      default:
        reply(false, null, `Unknown command: ${command}`);
    }
  } catch (err) {
    reply(false, null, err instanceof Error ? err.message : String(err));
  }
}

function connectToBridge() {
  if (socket && !socket.destroyed) {
    return;
  }

  if (!fs.existsSync(DISCOVERY_FILE)) {
    updateStatusBar(false);
    return;
  }

  let info;
  try {
    info = JSON.parse(fs.readFileSync(DISCOVERY_FILE, 'utf8'));
  } catch {
    updateStatusBar(false);
    return;
  }

  if (!info || !info.port || !info.token) {
    updateStatusBar(false);
    return;
  }

  const client = net.createConnection({ host: '127.0.0.1', port: info.port }, () => {
    socket = client;
    isConnected = true;
    buffer = '';
    updateStatusBar(true);
    send({
      type: 'hello',
      token: info.token,
      pid: process.pid,
      appName: vscode.env.appName,
      focused: vscode.window.state.focused,
      workspaceFolders: getWorkspaceFolders(),
      activeEditor: getActiveEditorInfo(),
    });
  });

  client.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let idx;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.type === 'command') {
          void handleCommand(msg);
        }
      } catch {
        // Ignore malformed lines
      }
    }
  });

  const cleanup = () => {
    isConnected = false;
    socket = null;
    updateStatusBar(false);
  };

  client.on('close', cleanup);
  client.on('error', cleanup);
}

function activate(context) {
  statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBarItem.command = 'typeflow.reconnect';
  updateStatusBar(false);
  context.subscriptions.push(statusBarItem);

  context.subscriptions.push(
    vscode.commands.registerCommand('typeflow.reconnect', () => {
      if (socket) {
        socket.destroy();
        socket = null;
      }
      connectToBridge();
    }),
    vscode.commands.registerCommand('typeflow.status', () => {
      vscode.window.showInformationMessage(
        isConnected
          ? 'TypeFlow Bridge: Connected'
          : 'TypeFlow Bridge: Disconnected (start TypeFlow desktop app to connect)'
      );
    }),
    vscode.window.onDidChangeWindowState((state) => {
      send({
        type: 'focusChanged',
        focused: state.focused,
        activeEditor: getActiveEditorInfo(),
      });
    }),
    vscode.window.onDidChangeActiveTextEditor(() => {
      sendStateSnapshot();
    })
  );

  connectToBridge();
  reconnectTimer = setInterval(() => {
    if (!isConnected) {
      connectToBridge();
    }
  }, 2000);
}

function deactivate() {
  if (reconnectTimer) {
    clearInterval(reconnectTimer);
    reconnectTimer = null;
  }
  if (socket) {
    socket.destroy();
    socket = null;
  }
}

module.exports = {
  activate,
  deactivate,
};
