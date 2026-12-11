import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import type { EditorDetectionResult, EditorKind } from './types';

const execFileAsync = promisify(execFile);

function firstExistingPath(candidates: string[]): string | null {
  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      return p;
    }
  }
  return null;
}

async function findCliOnPath(command: string): Promise<{ path: string | null; version?: string }> {
  try {
    const { stdout } = await execFileAsync('where.exe', [command], { timeout: 3000 });
    const firstLine = stdout.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || null;
    if (!firstLine) return { path: null };

    try {
      const verRes = await execFileAsync(firstLine, ['--version'], {
        timeout: 4000,
        shell: firstLine.toLowerCase().endsWith('.cmd'),
      });
      const version = verRes.stdout.split(/\r?\n/)[0]?.trim();
      return { path: firstLine, version };
    } catch {
      return { path: firstLine };
    }
  } catch {
    return { path: null };
  }
}

export async function detectEditors(): Promise<EditorDetectionResult[]> {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const programFiles = process.env['ProgramFiles'] || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

  const vscodeExe = firstExistingPath([
    path.join(localAppData, 'Programs', 'Microsoft VS Code', 'Code.exe'),
    path.join(programFiles, 'Microsoft VS Code', 'Code.exe'),
    path.join(programFilesX86, 'Microsoft VS Code', 'Code.exe'),
  ]);
  const vscodeCli = await findCliOnPath('code');

  const insidersExe = firstExistingPath([
    path.join(localAppData, 'Programs', 'Microsoft VS Code Insiders', 'Code - Insiders.exe'),
    path.join(programFiles, 'Microsoft VS Code Insiders', 'Code - Insiders.exe'),
  ]);
  const insidersCli = await findCliOnPath('code-insiders');

  const antigravityExe = firstExistingPath([
    path.join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
    path.join(programFiles, 'Antigravity', 'Antigravity.exe'),
  ]);
  const antigravityCli = await findCliOnPath('antigravity');

  const cursorExe = firstExistingPath([
    path.join(localAppData, 'Programs', 'cursor', 'Cursor.exe'),
    path.join(programFiles, 'Cursor', 'Cursor.exe'),
  ]);
  const cursorCli = await findCliOnPath('cursor');

  return [
    {
      kind: 'vscode',
      name: 'Visual Studio Code',
      cliCommand: vscodeCli.path || 'code',
      executablePath: vscodeExe,
      available: Boolean(vscodeExe || vscodeCli.path),
      version: vscodeCli.version,
      setupInstructions: vscodeCli.path
        ? undefined
        : 'Open VS Code, press Ctrl+Shift+P, and run "Shell Command: Install \'code\' command in PATH" (or TypeFlow will use Code.exe directly).',
    },
    {
      kind: 'antigravity',
      name: 'Google Antigravity',
      cliCommand: antigravityCli.path || 'antigravity',
      executablePath: antigravityExe,
      available: Boolean(antigravityExe || antigravityCli.path),
      version: antigravityCli.version,
      setupInstructions: antigravityCli.path
        ? undefined
        : 'Ensure Google Antigravity is installed and its CLI is available on PATH.',
    },
    {
      kind: 'cursor',
      name: 'Cursor',
      cliCommand: cursorCli.path || 'cursor',
      executablePath: cursorExe,
      available: Boolean(cursorExe || cursorCli.path),
      version: cursorCli.version,
      setupInstructions: cursorCli.path
        ? undefined
        : 'Install Cursor or add its CLI to PATH.',
    },
    {
      kind: 'insiders',
      name: 'VS Code Insiders',
      cliCommand: insidersCli.path || 'code-insiders',
      executablePath: insidersExe,
      available: Boolean(insidersExe || insidersCli.path),
      version: insidersCli.version,
    },
  ];
}

export function getTypeFlowProfilePaths(appDataDir: string) {
  const base = path.join(appDataDir, 'vscode-profile');
  const userDataDir = path.join(base, 'data');
  const userSettingsDir = path.join(userDataDir, 'User');
  const extensionsDir = path.join(base, 'extensions');
  return { base, userDataDir, userSettingsDir, extensionsDir };
}

/**
 * Ensures the isolated VS Code profile has deterministic typing settings
 * (disables auto-closing brackets/quotes, auto-indent, and autocomplete popups)
 * and installs the TypeFlow Bridge extension into the extensions directory.
 */
export function prepareIsolatedVSCodeProfile(
  appDataDir: string,
  extensionSourceDir: string
): { userDataDir: string; extensionsDir: string } {
  const { userDataDir, userSettingsDir, extensionsDir } = getTypeFlowProfilePaths(appDataDir);

  fs.mkdirSync(userSettingsDir, { recursive: true });
  fs.mkdirSync(extensionsDir, { recursive: true });

  const settingsPath = path.join(userSettingsDir, 'settings.json');
  const settings = {
    'editor.autoClosingBrackets': 'never',
    'editor.autoClosingQuotes': 'never',
    'editor.autoClosingComments': 'never',
    'editor.autoClosingDelete': 'never',
    'editor.autoClosingOvertype': 'never',
    'editor.autoSurround': 'never',
    'editor.autoIndent': 'none',
    'editor.formatOnType': false,
    'editor.formatOnPaste': false,
    'editor.acceptSuggestionOnEnter': 'off',
    'editor.quickSuggestions': {
      other: 'off',
      comments: 'off',
      strings: 'off',
    },
    'editor.parameterHints.enabled': false,
    'editor.suggestOnTriggerCharacters': false,
    'editor.tabCompletion': 'off',
    'editor.insertSpaces': false,
    'editor.detectIndentation': false,
    'files.autoSave': 'off',
    'workbench.startupEditor': 'none',
    'security.workspace.trust.enabled': false,
    'telemetry.telemetryLevel': 'off',
  };

  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf8');

  installBridgeExtensionToDir(extensionSourceDir, extensionsDir);
  return { userDataDir, extensionsDir };
}

export function installBridgeExtensionToDir(
  extensionSourceDir: string,
  targetExtensionsDir: string
): string {
  const targetExtPath = path.join(targetExtensionsDir, 'typeflow.typeflow-bridge-1.0.0');
  fs.mkdirSync(targetExtPath, { recursive: true });

  for (const file of ['package.json', 'extension.js']) {
    const src = path.join(extensionSourceDir, file);
    const dst = path.join(targetExtPath, file);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, dst);
    }
  }
  return targetExtPath;
}

export function installBridgeExtensionForDefaultVSCode(extensionSourceDir: string): string {
  const defaultExtDir = path.join(os.homedir(), '.vscode', 'extensions');
  return installBridgeExtensionToDir(extensionSourceDir, defaultExtDir);
}

export function launchEditorWithFolder(options: {
  editor: EditorDetectionResult;
  destinationFolder: string;
  useIsolatedProfile: boolean;
  appDataDir: string;
  extensionSourceDir: string;
  customCommand?: string;
}): void {
  const {
    editor,
    destinationFolder,
    useIsolatedProfile,
    appDataDir,
    extensionSourceDir,
    customCommand,
  } = options;

  const args: string[] = [];

  if (
    useIsolatedProfile &&
    (editor.kind === 'vscode' || editor.kind === 'insiders')
  ) {
    const { userDataDir, extensionsDir } = prepareIsolatedVSCodeProfile(
      appDataDir,
      extensionSourceDir
    );
    args.push('--user-data-dir', userDataDir, '--extensions-dir', extensionsDir);
  } else if (editor.kind === 'vscode') {
    installBridgeExtensionForDefaultVSCode(extensionSourceDir);
  }

  args.push('--new-window', destinationFolder);

  const cmd =
    editor.kind === 'custom' && customCommand
      ? customCommand
      : editor.executablePath || editor.cliCommand;

  const isCmdScript = cmd.toLowerCase().endsWith('.cmd');
  const spawnArgs = isCmdScript
    ? args.map((a) => (a.includes(' ') ? `"${a}"` : a))
    : args;
  const child = spawn(cmd, spawnArgs, {
    detached: true,
    stdio: 'ignore',
    shell: isCmdScript,
  });
  child.unref();
}

export function resolveEditorKindLabel(kind: EditorKind): string {
  switch (kind) {
    case 'vscode':
      return 'Visual Studio Code';
    case 'insiders':
      return 'VS Code Insiders';
    case 'antigravity':
      return 'Google Antigravity';
    case 'cursor':
      return 'Cursor';
    case 'custom':
      return 'Custom Editor';
  }
}
