import fs from 'fs';
import path from 'path';
import type {
  DestinationConflict,
  ProjectNode,
  ScanResult,
  VerificationResult,
} from './types';
import { computeFirstDiffIndex, countLines, tokenizeTextForTyping } from './textUtils';

export const DEFAULT_EXCLUDED_DIRS = [
  'node_modules',
  '.git',
  '.next',
  'dist',
  'build',
  'coverage',
];

function isBufferBinary(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 8192);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) {
      return true;
    }
  }
  return false;
}

export function scanSourceProject(
  sourceRoot: string,
  excludedDirs: string[] = DEFAULT_EXCLUDED_DIRS
): ScanResult {
  if (!fs.existsSync(sourceRoot)) {
    throw new Error(`Source folder does not exist: ${sourceRoot}`);
  }
  const stat = fs.statSync(sourceRoot);
  if (!stat.isDirectory()) {
    throw new Error(`Source path is not a directory: ${sourceRoot}`);
  }

  const excludedSet = new Set(excludedDirs.map((d) => d.trim().toLowerCase()).filter(Boolean));
  let totalFiles = 0;
  let includedFiles = 0;
  let totalDirectories = 0;
  let totalCharacters = 0;
  let binaryFilesSkipped = 0;

  function walk(currentDir: string, parentExcluded: boolean): ProjectNode[] {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    // Sort directories first, then files, alphabetically
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) {
        return a.isDirectory() ? -1 : 1;
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });

    const nodes: ProjectNode[] = [];

    for (const entry of entries) {
      const absPath = path.join(currentDir, entry.name);
      const relPath = path.relative(sourceRoot, absPath).replace(/\\/g, '/');

      if (entry.isDirectory()) {
        totalDirectories++;
        const isDefaultExcluded = parentExcluded || excludedSet.has(entry.name.toLowerCase());
        const children = walk(absPath, isDefaultExcluded);
        nodes.push({
          id: relPath,
          name: entry.name,
          relativePath: relPath,
          absolutePath: absPath,
          type: 'directory',
          included: !isDefaultExcluded,
          excludedByDefault: isDefaultExcluded,
          sizeBytes: 0,
          charCount: children.reduce((acc, c) => acc + c.charCount, 0),
          lineCount: 0,
          isBinary: false,
          status: 'pending',
          children,
        });
      } else if (entry.isFile()) {
        totalFiles++;
        const fileStat = fs.statSync(absPath);
        const rawBuf = fs.readFileSync(absPath);
        const binary = isBufferBinary(rawBuf);
        if (binary) {
          binaryFilesSkipped++;
        }

        let charCount = 0;
        let lineCount = 0;
        if (!binary) {
          const text = rawBuf.toString('utf8');
          charCount = tokenizeTextForTyping(text).length;
          lineCount = countLines(text);
        }

        const included = !parentExcluded && !binary;
        if (included) {
          includedFiles++;
          totalCharacters += charCount;
        }

        nodes.push({
          id: relPath,
          name: entry.name,
          relativePath: relPath,
          absolutePath: absPath,
          type: 'file',
          included,
          excludedByDefault: parentExcluded || binary,
          sizeBytes: fileStat.size,
          charCount,
          lineCount,
          isBinary: binary,
          status: included ? 'pending' : 'skipped',
        });
      }
    }

    return nodes;
  }

  const tree = walk(sourceRoot, false);

  return {
    sourceRoot,
    tree,
    totalFiles,
    includedFiles,
    totalDirectories,
    totalCharacters,
    excludedDirectories: excludedDirs,
    binaryFilesSkipped,
  };
}

export function flattenIncludedFiles(tree: ProjectNode[]): ProjectNode[] {
  const result: ProjectNode[] = [];
  function visit(nodes: ProjectNode[]) {
    for (const node of nodes) {
      if (node.type === 'directory') {
        if (node.included && node.children) {
          visit(node.children);
        }
      } else if (node.included && !node.isBinary) {
        result.push(node);
      }
    }
  }
  visit(tree);
  return result;
}

export function checkDestinationConflicts(
  destinationRoot: string,
  files: ProjectNode[]
): DestinationConflict[] {
  const conflicts: DestinationConflict[] = [];
  for (const file of files) {
    const destPath = path.join(destinationRoot, file.relativePath);
    if (fs.existsSync(destPath)) {
      const stat = fs.statSync(destPath);
      conflicts.push({
        relativePath: file.relativePath,
        destinationPath: destPath,
        existingSizeBytes: stat.size,
      });
    }
  }
  return conflicts;
}

export function verifyFilesAgainstSource(
  sourceRoot: string,
  destinationRoot: string,
  relativePaths: string[]
): VerificationResult {
  let matched = 0;
  const mismatched: VerificationResult['mismatched'] = [];
  const missing: string[] = [];

  for (const relPath of relativePaths) {
    const srcPath = path.join(sourceRoot, relPath);
    const dstPath = path.join(destinationRoot, relPath);

    if (!fs.existsSync(dstPath)) {
      missing.push(relPath);
      continue;
    }

    const srcContent = fs.readFileSync(srcPath, 'utf8');
    const dstContent = fs.readFileSync(dstPath, 'utf8');

    if (srcContent === dstContent) {
      matched++;
      continue;
    }

    const normSrc = srcContent.replace(/\r\n/g, '\n');
    const normDst = dstContent.replace(/\r\n/g, '\n');

    if (normSrc === normDst) {
      mismatched.push({
        relativePath: relPath,
        sourceLength: srcContent.length,
        destLength: dstContent.length,
        firstDiffIndex: computeFirstDiffIndex(srcContent, dstContent),
        reason: 'Line endings differ (CRLF vs LF); text content is identical.',
      });
    } else {
      mismatched.push({
        relativePath: relPath,
        sourceLength: srcContent.length,
        destLength: dstContent.length,
        firstDiffIndex: computeFirstDiffIndex(srcContent, dstContent),
        reason: 'Content mismatch between source and destination.',
      });
    }
  }

  return {
    totalChecked: relativePaths.length,
    matched,
    mismatched,
    missing,
  };
}
