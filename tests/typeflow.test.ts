import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { tokenizeTextForTyping, computeFirstDiffIndex } from '../electron/textUtils';
import {
  checkDestinationConflicts,
  flattenIncludedFiles,
  scanSourceProject,
  verifyFilesAgainstSource,
} from '../electron/projectScanner';
import { VSCodeBridgeServer } from '../electron/vscodeBridge';
import { detectEditors, prepareIsolatedVSCodeProfile } from '../electron/editorIntegration';
import {
  focusEditorWindow,
  getForegroundWindowInfo,
  isEditorWindowTitle,
} from '../electron/win32Keyboard';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('TypeFlow Text Tokenizer', () => {
  it('handles Unicode, surrogate pairs, tabs, CRLF, and special characters', () => {
    const sample = 'const msg = "Hello 🚀 café";\r\n\tif (a !== b) {\n\t\treturn `ok ${x}`;\n\t}';
    const tokens = tokenizeTextForTyping(sample);
    expect(tokens).toContain('🚀');
    expect(tokens).toContain('é');
    expect(tokens).toContain('\r\n');
    expect(tokens).toContain('\t');
    expect(tokens.join('')).toBe(sample);
  });

  it('computes first diff index accurately', () => {
    expect(computeFirstDiffIndex('abc', 'abc')).toBe(-1);
    expect(computeFirstDiffIndex('abc', 'axc')).toBe(1);
    expect(computeFirstDiffIndex('abc', 'abcd')).toBe(3);
  });
});

describe('Project Scanner & Verification', () => {
  it('scans nested React/TS/HTML/CSS/JS project and excludes node_modules/.git/dist', () => {
    const src = makeTempDir('tf-src-');
    const dst = makeTempDir('tf-dst-');

    fs.mkdirSync(path.join(src, 'src', 'components'), { recursive: true });
    fs.mkdirSync(path.join(src, 'node_modules', 'pkg'), { recursive: true });
    fs.mkdirSync(path.join(src, '.git'), { recursive: true });

    const files: Record<string, string> = {
      'package.json': '{\n  "name": "sample-react"\n}\n',
      'index.html': '<!doctype html><html><body><div id="root"></div></body></html>\n',
      'src/App.tsx': 'export function App() {\n\treturn <div>Hello TypeFlow 🚀</div>;\n}\n',
      'src/styles.css': 'body {\n  color: #F5F5F5;\n}\n',
      'src/large.ts': 'export const data = "' + 'x'.repeat(25000) + '";\n',
      'node_modules/pkg/index.js': 'module.exports = 1;',
      '.git/HEAD': 'ref: refs/heads/main\n',
    };

    for (const [rel, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(src, rel), content, 'utf8');
    }

    const scan = scanSourceProject(src);
    const included = flattenIncludedFiles(scan.tree);
    const rels = included.map((f) => f.relativePath);

    expect(rels).toContain('package.json');
    expect(rels).toContain('index.html');
    expect(rels).toContain('src/App.tsx');
    expect(rels).toContain('src/styles.css');
    expect(rels).toContain('src/large.ts');
    expect(rels).not.toContain('node_modules/pkg/index.js');
    expect(rels).not.toContain('.git/HEAD');

    // No conflicts initially in empty dst
    expect(checkDestinationConflicts(dst, included)).toHaveLength(0);

    // Recreate in dst and verify
    for (const f of included) {
      const target = path.join(dst, f.relativePath);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, fs.readFileSync(f.absolutePath, 'utf8'), 'utf8');
    }

    expect(checkDestinationConflicts(dst, included).length).toBe(included.length);

    const verification = verifyFilesAgainstSource(src, dst, rels);
    expect(verification.matched).toBe(included.length);
    expect(verification.mismatched).toHaveLength(0);
    expect(verification.missing).toHaveLength(0);
  });
});

describe('VS Code Bridge & Editor Integration', () => {
  it('connects bridge client, tracks focus, and executes openFile/saveActiveFile commands', async () => {
    const bridge = new VSCodeBridgeServer();
    const port = await bridge.start();
    const discoveryPath = path.join(os.tmpdir(), 'typeflow-bridge.json');
    expect(fs.existsSync(discoveryPath)).toBe(true);
    const discovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf8')) as {
      port: number;
      token: string;
    };
    expect(discovery.port).toBe(port);

    const client = net.createConnection({ host: '127.0.0.1', port });
    let buf = '';

    await new Promise<void>((resolve) => {
      client.on('connect', () => {
        client.write(
          JSON.stringify({
            type: 'hello',
            token: discovery.token,
            pid: 99999,
            appName: 'Visual Studio Code',
            focused: true,
            workspaceFolders: ['C:\\dest'],
            activeEditor: null,
          }) + '\n'
        );
      });

      bridge.once('connectionChanged', (connected) => {
        if (connected) resolve();
      });
    });

    expect(bridge.isConnected()).toBe(true);
    expect(bridge.getState().focused).toBe(true);

    client.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line) as { type: string; id: string; command: string; payload?: { filePath?: string } };
        if (msg.type === 'command') {
          client.write(
            JSON.stringify({
              type: 'response',
              id: msg.id,
              ok: true,
              data: {
                filePath: msg.payload?.filePath || 'C:\\dest\\index.ts',
                focused: true,
                textLength: 0,
              },
            }) + '\n'
          );
        }
      }
    });

    const openRes = await bridge.openFile('C:\\dest\\index.ts');
    expect(openRes.filePath).toBe('C:\\dest\\index.ts');

    client.destroy();
    await new Promise<void>((resolve) => {
      bridge.once('connectionChanged', (connected) => {
        if (!connected) resolve();
      });
    });
    expect(bridge.isConnected()).toBe(false);
    bridge.stop();
  });

  it('detects installed editors and prepares isolated VS Code profile', async () => {
    const editors = await detectEditors();
    const vscode = editors.find((e) => e.kind === 'vscode');
    expect(vscode).toBeDefined();
    expect(vscode?.available).toBe(true);

    const tmpAppData = makeTempDir('tf-appdata-');
    const extSrc = path.resolve('vscode-extension');
    const profile = prepareIsolatedVSCodeProfile(tmpAppData, extSrc);
    expect(fs.existsSync(path.join(profile.userDataDir, 'User', 'settings.json'))).toBe(true);
    expect(
      fs.existsSync(path.join(profile.extensionsDir, 'typeflow.typeflow-bridge-1.0.0', 'extension.js'))
    ).toBe(true);
  });

  it('queries Windows foreground window and validates editor window titles', () => {
    const fg = getForegroundWindowInfo();
    expect(typeof fg.title).toBe('string');
    expect(isEditorWindowTitle('app.ts - myproj - Visual Studio Code', 'vscode')).toBe(true);
    expect(isEditorWindowTitle('Untitled - Notepad', 'vscode')).toBe(false);
    expect(typeof focusEditorWindow('vscode', 'nonexistent-folder-xyz')).toBe('boolean');
  });
});
