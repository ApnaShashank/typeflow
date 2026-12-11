import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  FileCode2,
  Folder,
  FolderOpen,
  Keyboard,
  Loader2,
  MinusCircle,
  XCircle,
} from 'lucide-react';
import type { FileExecutionStatus, ProjectNode } from '../../electron/types';

interface FileTreeProps {
  nodes: ProjectNode[];
  onToggleInclude: (relativePath: string, included: boolean) => void;
  disabled?: boolean;
  currentFileRelativePath: string | null;
}

const STATUS_BADGE: Record<
  FileExecutionStatus,
  { label: string; color: string; icon: React.ReactNode }
> = {
  pending: {
    label: 'Pending',
    color: 'text-[#9CA3AF]',
    icon: <Circle className="w-3.5 h-3.5 text-[#6B7280]" />,
  },
  creating: {
    label: 'Creating',
    color: 'text-[#FBBF24]',
    icon: <Loader2 className="w-3.5 h-3.5 text-[#FBBF24] animate-spin" />,
  },
  typing: {
    label: 'Typing',
    color: 'text-[#7C9CFF]',
    icon: <Keyboard className="w-3.5 h-3.5 text-[#7C9CFF]" />,
  },
  completed: {
    label: 'Completed',
    color: 'text-[#34D399]',
    icon: <CheckCircle2 className="w-3.5 h-3.5 text-[#34D399]" />,
  },
  failed: {
    label: 'Failed',
    color: 'text-[#F87171]',
    icon: <XCircle className="w-3.5 h-3.5 text-[#F87171]" />,
  },
  skipped: {
    label: 'Skipped',
    color: 'text-[#6B7280]',
    icon: <MinusCircle className="w-3.5 h-3.5 text-[#6B7280]" />,
  },
};

const TreeNodeRow: React.FC<{
  node: ProjectNode;
  depth: number;
  onToggleInclude: (relativePath: string, included: boolean) => void;
  disabled?: boolean;
  currentFileRelativePath: string | null;
}> = ({ node, depth, onToggleInclude, disabled, currentFileRelativePath }) => {
  const [expanded, setExpanded] = useState(depth < 1 && !node.excludedByDefault);
  const isCurrent = node.type === 'file' && node.relativePath === currentFileRelativePath;
  const badge = STATUS_BADGE[node.status];

  return (
    <div>
      <div
        className={`flex items-center gap-2 py-1 px-2 rounded text-xs transition-colors ${
          isCurrent
            ? 'bg-[var(--tf-accent)]/15 border border-[var(--tf-accent)]/40'
            : 'hover:bg-[var(--tf-surface-2)]/70'
        }`}
        style={{ paddingLeft: `${depth * 14 + 8}px` }}
      >
        {node.type === 'directory' ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="text-[#9CA3AF] hover:text-[#F5F5F5] p-0.5"
          >
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
        ) : (
          <span className="w-4" />
        )}

        <input
          type="checkbox"
          checked={node.included}
          disabled={disabled || node.isBinary}
          onChange={(e) => onToggleInclude(node.relativePath, e.target.checked)}
          className="rounded border-[#303440] bg-[#111318] accent-[#7C9CFF] cursor-pointer disabled:opacity-40"
          title={node.isBinary ? 'Binary file cannot be typed via keyboard' : 'Include in typing run'}
        />

        {node.type === 'directory' ? (
          expanded ? (
            <FolderOpen className="w-3.5 h-3.5 text-[#7C9CFF] shrink-0" />
          ) : (
            <Folder className="w-3.5 h-3.5 text-[#7C9CFF]/80 shrink-0" />
          )
        ) : (
          <FileCode2 className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0" />
        )}

        <span
          className={`truncate flex-1 ${
            node.included ? 'text-[var(--tf-text)]' : 'text-[var(--tf-muted)] opacity-60 line-through'
          }`}
          title={node.relativePath}
        >
          {node.name}
        </span>

        {node.type === 'file' && (
          <div className="flex items-center gap-2 shrink-0">
            {node.isBinary ? (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#303440]/60 text-[#9CA3AF]">
                Binary
              </span>
            ) : (
              <span className="text-[11px] text-[#9CA3AF] tabular-nums">
                {node.charCount.toLocaleString()} ch
              </span>
            )}
            <span className={`flex items-center gap-1 text-[11px] ${badge.color}`} title={node.errorMessage}>
              {badge.icon}
              <span className="hidden sm:inline">{badge.label}</span>
            </span>
          </div>
        )}
      </div>

      {node.type === 'directory' && expanded && node.children && (
        <div>
          {node.children.map((child) => (
            <TreeNodeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              onToggleInclude={onToggleInclude}
              disabled={disabled}
              currentFileRelativePath={currentFileRelativePath}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const FileTree: React.FC<FileTreeProps> = ({
  nodes,
  onToggleInclude,
  disabled,
  currentFileRelativePath,
}) => {
  if (nodes.length === 0) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-[#6B7280] p-6 text-center">
        Select a source project folder to scan and preview its file tree.
      </div>
    );
  }

  return (
    <div className="py-1 space-y-0.5">
      {nodes.map((node) => (
        <TreeNodeRow
          key={node.id}
          node={node}
          depth={0}
          onToggleInclude={onToggleInclude}
          disabled={disabled}
          currentFileRelativePath={currentFileRelativePath}
        />
      ))}
    </div>
  );
};
