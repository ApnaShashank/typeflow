import koffi from 'koffi';

const INPUT_KEYBOARD = 1;
const KEYEVENTF_KEYUP = 0x0002;
const KEYEVENTF_UNICODE = 0x0004;
const SW_RESTORE = 9;

export const VK_RETURN = 0x0d;
export const VK_TAB = 0x09;
export const VK_CONTROL = 0x11;
export const VK_HOME = 0x24;
export const VK_S = 0x53;

interface Win32Bindings {
  GetForegroundWindow: () => unknown;
  GetWindowTextW: (hwnd: unknown, buf: Buffer, maxCount: number) => number;
  GetWindowThreadProcessId: (hwnd: unknown, lpdwProcessId: Buffer | null) => number;
  GetCurrentThreadId: () => number;
  AttachThreadInput: (idAttach: number, idAttachTo: number, fAttach: boolean) => boolean;
  SetForegroundWindow: (hwnd: unknown) => boolean;
  BringWindowToTop: (hwnd: unknown) => boolean;
  ShowWindow: (hwnd: unknown, nCmdShow: number) => boolean;
  IsIconic: (hwnd: unknown) => boolean;
  IsWindowVisible: (hwnd: unknown) => boolean;
  EnumWindows: (lpEnumFunc: unknown, lParam: number) => boolean;
  enumCallbackProto: unknown;
  SendInput: (cInputs: number, pInputs: unknown[], cbSize: number) => number;
  inputSize: number;
}

let bindings: Win32Bindings | null = null;
const sharedTitleBuf = Buffer.alloc(512 * 2);
const sharedPidBuf = Buffer.alloc(4);

function ensureBindings(): Win32Bindings {
  if (bindings) return bindings;

  if (process.platform !== 'win32') {
    throw new Error('Win32 keyboard automation is only supported on Windows.');
  }

  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');

  const KEYBDINPUT = koffi.struct('KEYBDINPUT', {
    wVk: 'uint16',
    wScan: 'uint16',
    dwFlags: 'uint32',
    time: 'uint32',
    dwExtraInfo: 'uintptr',
  });

  const MOUSEINPUT = koffi.struct('MOUSEINPUT', {
    dx: 'int32',
    dy: 'int32',
    mouseData: 'uint32',
    dwFlags: 'uint32',
    time: 'uint32',
    dwExtraInfo: 'uintptr',
  });

  const INPUT_UNION = koffi.union('INPUT_UNION', {
    mi: MOUSEINPUT,
    ki: KEYBDINPUT,
  });

  const INPUT = koffi.struct('INPUT', {
    type: 'uint32',
    u: INPUT_UNION,
  });

  const GetForegroundWindow = user32.func('void* __stdcall GetForegroundWindow()');
  const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(void* hWnd, uint16* lpString, int nMaxCount)');
  const GetWindowThreadProcessId = user32.func(
    'uint32 __stdcall GetWindowThreadProcessId(void* hWnd, uint32* lpdwProcessId)'
  );
  const GetCurrentThreadId = kernel32.func('uint32 __stdcall GetCurrentThreadId()');
  const AttachThreadInput = user32.func(
    'bool __stdcall AttachThreadInput(uint32 idAttach, uint32 idAttachTo, bool fAttach)'
  );
  const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(void* hWnd)');
  const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(void* hWnd)');
  const ShowWindow = user32.func('bool __stdcall ShowWindow(void* hWnd, int nCmdShow)');
  const IsIconic = user32.func('bool __stdcall IsIconic(void* hWnd)');
  const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(void* hWnd)');
  const EnumWindowsProc = koffi.proto('bool __stdcall EnumWindowsProc(void* hWnd, intptr lParam)');
  const EnumWindowsProcPtr = koffi.pointer(EnumWindowsProc);
  const EnumWindows = user32.func('bool __stdcall EnumWindows(EnumWindowsProc* lpEnumFunc, intptr lParam)');
  const SendInput = user32.func('uint32 __stdcall SendInput(uint32 cInputs, INPUT* pInputs, int cbSize)');

  bindings = {
    GetForegroundWindow,
    GetWindowTextW,
    GetWindowThreadProcessId,
    GetCurrentThreadId,
    AttachThreadInput,
    SetForegroundWindow,
    BringWindowToTop,
    ShowWindow,
    IsIconic,
    IsWindowVisible,
    EnumWindows,
    enumCallbackProto: EnumWindowsProcPtr,
    SendInput,
    inputSize: koffi.sizeof(INPUT),
  };

  return bindings;
}

export interface ForegroundWindowInfo {
  title: string;
  pid: number;
  hasWindow: boolean;
}

export function getForegroundWindowInfo(): ForegroundWindowInfo {
  if (process.platform !== 'win32') {
    return { title: '', pid: 0, hasWindow: false };
  }
  const api = ensureBindings();
  const hwnd = api.GetForegroundWindow();
  if (!hwnd) {
    return { title: '', pid: 0, hasWindow: false };
  }

  const len = api.GetWindowTextW(hwnd, sharedTitleBuf, 512);
  const title = len > 0 ? sharedTitleBuf.toString('utf16le', 0, len * 2) : '';

  api.GetWindowThreadProcessId(hwnd, sharedPidBuf);
  const pid = sharedPidBuf.readUInt32LE(0);

  return { title, pid, hasWindow: true };
}

function makeKeyboardInput(wVk: number, wScan: number, dwFlags: number) {
  return {
    type: INPUT_KEYBOARD,
    u: {
      ki: {
        wVk,
        wScan,
        dwFlags,
        time: 0,
        dwExtraInfo: 0,
      },
    },
  };
}

function dispatchInputs(inputs: ReturnType<typeof makeKeyboardInput>[]): void {
  const api = ensureBindings();
  const sent = api.SendInput(inputs.length, inputs, api.inputSize);
  if (sent !== inputs.length) {
    throw new Error(
      `Windows SendInput failed (sent ${sent}/${inputs.length} events). Target window may be elevated (Administrator) or desktop is locked.`
    );
  }
}

export function sendVirtualKey(vk: number): void {
  dispatchInputs([
    makeKeyboardInput(vk, 0, 0),
    makeKeyboardInput(vk, 0, KEYEVENTF_KEYUP),
  ]);
}

export function sendKeyCombo(modifiers: number[], key: number): void {
  const inputs: ReturnType<typeof makeKeyboardInput>[] = [];
  for (const mod of modifiers) {
    inputs.push(makeKeyboardInput(mod, 0, 0));
  }
  inputs.push(makeKeyboardInput(key, 0, 0));
  inputs.push(makeKeyboardInput(key, 0, KEYEVENTF_KEYUP));
  for (let i = modifiers.length - 1; i >= 0; i--) {
    inputs.push(makeKeyboardInput(modifiers[i], 0, KEYEVENTF_KEYUP));
  }
  dispatchInputs(inputs);
}

/**
 * Types a single character (including surrogate pairs for non-BMP Unicode)
 * or control character (\n, \t) using Windows SendInput.
 */
export function typeCharacter(ch: string): void {
  if (ch === '\n' || ch === '\r') {
    sendVirtualKey(VK_RETURN);
    return;
  }
  if (ch === '\t') {
    sendVirtualKey(VK_TAB);
    return;
  }

  const inputs: ReturnType<typeof makeKeyboardInput>[] = [];
  for (let i = 0; i < ch.length; i++) {
    const codeUnit = ch.charCodeAt(i);
    inputs.push(makeKeyboardInput(0, codeUnit, KEYEVENTF_UNICODE));
    inputs.push(makeKeyboardInput(0, codeUnit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP));
  }
  if (inputs.length > 0) {
    dispatchInputs(inputs);
  }
}

export function isEditorWindowTitle(title: string, editorKind: string): boolean {
  const lower = title.toLowerCase();
  if (!lower) return false;
  switch (editorKind) {
    case 'vscode':
      return lower.includes('visual studio code');
    case 'insiders':
      return lower.includes('visual studio code - insiders');
    case 'antigravity':
      return lower.includes('antigravity');
    case 'cursor':
      return lower.includes('cursor');
    case 'custom':
      return true;
    default:
      return (
        lower.includes('visual studio code') ||
        lower.includes('antigravity') ||
        lower.includes('cursor')
      );
  }
}

/**
 * Finds the visible target editor window (preferring one matching preferredFolderName)
 * and brings it to the foreground.
 */
export function focusEditorWindow(
  editorKind: string,
  preferredFolderName?: string
): boolean {
  if (process.platform !== 'win32') return false;
  const api = ensureBindings();

  const preferredLower = preferredFolderName ? preferredFolderName.toLowerCase() : '';
  let exactHwnd: unknown = null;
  let fallbackHwnd: unknown = null;

  const cb = koffi.register((hwnd: unknown) => {
    if (!api.IsWindowVisible(hwnd)) return true;
    const len = api.GetWindowTextW(hwnd, sharedTitleBuf, 512);
    if (len <= 0) return true;
    const title = sharedTitleBuf.toString('utf16le', 0, len * 2);
    if (title.includes('TypeFlow')) return true;
    if (isEditorWindowTitle(title, editorKind)) {
      if (preferredLower && title.toLowerCase().includes(preferredLower)) {
        exactHwnd = hwnd;
        return false; // found exact workspace window
      }
      if (!fallbackHwnd) {
        fallbackHwnd = hwnd;
      }
    }
    return true;
  }, api.enumCallbackProto as never);

  try {
    api.EnumWindows(cb, 0);
  } finally {
    koffi.unregister(cb);
  }

  const targetHwnd = exactHwnd || fallbackHwnd;
  if (!targetHwnd) return false;

  const fgHwnd = api.GetForegroundWindow();
  const fgThread = fgHwnd ? api.GetWindowThreadProcessId(fgHwnd, null) : 0;
  const curThread = api.GetCurrentThreadId();
  const attached =
    fgThread !== 0 && fgThread !== curThread
      ? api.AttachThreadInput(curThread, fgThread, true)
      : false;

  try {
    if (api.IsIconic(targetHwnd)) {
      api.ShowWindow(targetHwnd, SW_RESTORE);
    }
    api.BringWindowToTop(targetHwnd);
    return api.SetForegroundWindow(targetHwnd);
  } finally {
    if (attached) {
      api.AttachThreadInput(curThread, fgThread, false);
    }
  }
}
