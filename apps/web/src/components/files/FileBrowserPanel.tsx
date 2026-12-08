import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  executeAtomQuery,
  isAtomCommandInterrupted,
  runAtomCommand,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthFilesystemWriteScope,
  type EnvironmentId,
  type ProjectEntry,
} from "@t3tools/contracts";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  FilePlusIcon,
  FolderPlusIcon,
  XIcon,
} from "lucide-react";
import {
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  COMPOSER_MENTION_DRAG_TYPE,
  composerMentionFromTreePath,
} from "~/components/chat/composerMentionDrag";
import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupInput } from "~/components/ui/input-group";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { toastManager } from "~/components/ui/toast";
import { useComposerHandleContext } from "~/composerHandleContext";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { useFileContextMenu, type FileContextMenuAction } from "~/fileContextMenu";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import { useWorkspaceMutationRefresh } from "~/hooks/useWorkspaceMutationRefresh";
import { m } from "~/i18n/messages";
import { cn, isMacPlatform } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { useProjectContentSearch, useProjectPathSearch } from "~/state/queries";
import { useEnvironmentScope } from "~/state/session";
import { type PreviewAction, subscribePreviewAction } from "../preview/previewActionBus";
import {
  basenameOf,
  filenameStemEndIndex,
  joinExplorerRelativePath,
  parentDirectoryOf,
  resolveTargetParentDirectory,
  type ExplorerInlineAction,
} from "./explorerActions";
import { ExplorerContentSearchResults } from "./ExplorerContentSearchResults";
import { collectDroppedExternalEntries, readDroppedFileAsBase64 } from "./explorerDropImport";
import {
  ancestorDirectoriesOf,
  buildExplorerTree,
  canMoveExplorerPath,
  flattenVisibleTree,
  movedExplorerPath,
  type ExplorerTreeNode,
} from "./explorerTreeModel";
import { FileExplorerIcon } from "./FileExplorerIcon";
import { joinHostPath } from "./filePath";
import { isMarkdownPreviewFile } from "./filePreviewMode";
import { readExpandedDirectories, writeExpandedDirectories } from "./fileTreeExpansion";
import { loadFileAncestors } from "./loadFileAncestors";
import { useDirectoryEntries } from "./useDirectoryEntries";
import { useFileDownload } from "./useFileDownload";

const INTERNAL_EXPLORER_DRAG_TYPE = "application/x-t3-explorer-paths";
const DRAG_HOVER_EXPAND_DELAY_MS = 500;
const INDENT_STEP_PX = 14;

interface FileBrowserPanelProps {
  environmentId: EnvironmentId;
  cwd: string;
  projectName: string;
  selectedPath: string | null;
  selectedPathRevealId: number;
  onOpenFile: (relativePath: string, line?: number) => void;
  onOpenFilePreview?: (relativePath: string) => void;
  /** Host-folder entries use absolute paths. Avoid full traversal: disable expand-all and search only
   * loaded folders. */
  hostFolder?: boolean;
  onRefreshSelectedFile?: () => void;
  workspaceMutationId: string | null;
  answersPanelFind?: boolean;
  headerStart?: ReactNode;
}

interface ExplorerClipboardState {
  readonly mode: "cut" | "copy";
  readonly paths: ReadonlyArray<string>;
}

function RefreshFilesButton(props: { isPending: boolean; onRefresh: () => void }) {
  const gt = useGT();
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={gt`Refresh workspace files`}
          onClick={props.onRefresh}
        />
      }
      label={props.isPending ? gt`Refreshing…` : gt`Refresh files`}
    >
      <RefreshIcon refreshing={props.isPending} />
    </SharedTooltipTrigger>
  );
}

function SearchOptionToggle({
  active,
  label,
  title,
  onToggle,
}: {
  readonly active: boolean;
  readonly label: string;
  readonly title: string;
  readonly onToggle: () => void;
}) {
  return (
    <SharedTooltipTrigger
      label={title}
      render={
        <button
          type="button"
          aria-pressed={active}
          aria-label={title}
          onClick={onToggle}
          className={cn(
            "flex h-5 min-w-5 items-center justify-center rounded-xs px-1 font-mono text-3xs font-medium transition-colors",
            active
              ? "bg-primary/20 text-foreground ring-1 ring-inset ring-primary/50"
              : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        />
      }
    >
      {label}
    </SharedTooltipTrigger>
  );
}

function FileSearchField({
  ref,
  caseSensitive,
  wholeWord,
  useRegex,
  showContentOptions,
  onToggleCaseSensitive,
  onToggleWholeWord,
  onToggleUseRegex,
  ...props
}: {
  ariaLabel: string;
  name: string;
  onClose: () => void;
  onValueChange: (value: string) => void;
  ref: Ref<HTMLInputElement>;
  value: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  useRegex: boolean;
  showContentOptions: boolean;
  onToggleCaseSensitive: () => void;
  onToggleWholeWord: () => void;
  onToggleUseRegex: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <InputGroup variant="ghost" className="h-7 min-w-0 flex-1">
        {/* Native search inputs clear on Escape even during IME composition. */}
        <InputGroupInput
          ref={ref}
          type="text"
          role="searchbox"
          name={props.name}
          size="sm"
          value={props.value}
          aria-label={props.ariaLabel}
          placeholder={showContentOptions ? gt`Search files or text` : gt`Search files`}
          data-workspace-focus-default
          spellCheck={false}
          onChange={(event) => props.onValueChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229)
              return;
            if (props.value || event.repeat) {
              event.preventDefault();
              event.stopPropagation();
              if (props.value) props.onClose();
              return;
            }
            props.onClose();
            event.currentTarget.blur();
          }}
        />
      </InputGroup>
      {props.value ? (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Clear search`}
          onClick={props.onClose}
        >
          <XIcon className="size-3" />
        </Button>
      ) : null}
      {showContentOptions ? (
        <div className="flex shrink-0 items-center gap-0.5">
          <SearchOptionToggle
            active={caseSensitive}
            // oxlint-disable-next-line t3code/no-untranslated-copy -- universal case-sensitivity symbol
            label="Aa"
            title={gt`Match case`}
            onToggle={onToggleCaseSensitive}
          />
          <SearchOptionToggle
            active={wholeWord}
            label="ab"
            title={gt`Match whole word`}
            onToggle={onToggleWholeWord}
          />
          <SearchOptionToggle
            active={useRegex}
            label=".*"
            title={gt`Use regular expression`}
            onToggle={onToggleUseRegex}
          />
        </div>
      ) : null}
    </div>
  );
}

function uniqueDuplicatePath(
  sourcePath: string,
  targetDir: string,
  existingPaths: ReadonlySet<string>,
): string {
  const name = basenameOf(sourcePath);
  const dotIndex = name.lastIndexOf(".");
  const hasExt = dotIndex > 0;
  const stem = hasExt ? name.slice(0, dotIndex) : name;
  const ext = hasExt ? name.slice(dotIndex) : "";

  const candidate = (suffix: string) => {
    const filename = `${stem}${suffix}${ext}`;
    return targetDir ? `${targetDir}/${filename}` : filename;
  };

  if (!existingPaths.has(candidate(""))) return candidate("");
  if (!existingPaths.has(candidate(" copy"))) return candidate(" copy");
  for (let index = 2; index < 1000; index++) {
    const next = candidate(` copy ${index}`);
    if (!existingPaths.has(next)) return next;
  }
  return candidate(` copy ${Date.now()}`);
}

export default function FileBrowserPanel({
  environmentId,
  cwd,
  projectName,
  selectedPath,
  selectedPathRevealId,
  onOpenFile,
  onOpenFilePreview,
  onRefreshSelectedFile,
  workspaceMutationId,
  hostFolder = false,
  answersPanelFind = false,
  headerStart,
}: FileBrowserPanelProps) {
  const panelPath = (relativePath: string) =>
    hostFolder ? joinHostPath(cwd, relativePath) : relativePath;
  const gt = useGT();
  const messages = useMessages();
  const { resolvedTheme } = useTheme();
  const canWriteFiles = useEnvironmentScope(environmentId, AuthFilesystemWriteScope) && !hostFolder;
  const composerRef = useComposerHandleContext();
  const fileContextMenu = useFileContextMenu(environmentId);
  const downloadFile = useFileDownload(environmentId);

  const {
    entries: directoryEntries,
    load,
    refresh,
    revalidate,
    ready,
    error,
    isPending,
  } = useDirectoryEntries(environmentId, cwd);

  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [useRegex, setUseRegex] = useState(false);

  const storageRoot = `${environmentId}:${cwd}`;
  const [expandedDirs, setExpandedDirs] = useState<ReadonlySet<string>>(
    () => new Set(readExpandedDirectories(storageRoot)),
  );
  const [selectedPaths, setSelectedPaths] = useState<ReadonlyArray<string>>(() =>
    selectedPath ? [selectedPath] : [],
  );
  const [focusedPath, setFocusedPath] = useState<string | null>(selectedPath);
  const [clipboard, setClipboard] = useState<ExplorerClipboardState | null>(null);
  const [dragOverDir, setDragOverDir] = useState<string | null>(null);
  const [inlineAction, setInlineAction] = useState<ExplorerInlineAction | null>(null);
  const [inlineInputValue, setInlineInputValue] = useState("");
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [inlineSubmitting, setInlineSubmitting] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const inlineInputRef = useRef<HTMLInputElement | null>(null);
  const treeContainerRef = useRef<HTMLDivElement | null>(null);
  const handledRevealRef = useRef<{ path: string; revealId: number } | null>(null);
  const internalDragPathsRef = useRef<ReadonlyArray<string>>([]);
  const dragHoverExpandTimerRef = useRef<number | null>(null);
  const dragHoverTargetRef = useRef<string | null>(null);

  const trimmedQuery = query.trim();
  const pathSearch = useProjectPathSearch(
    { environmentId, cwd: hostFolder ? null : cwd, query: query.slice(0, 256) },
    200,
    undefined,
    messages,
  );
  const contentSearch = useProjectContentSearch(
    {
      environmentId,
      cwd: hostFolder ? null : cwd,
      query: query.slice(0, 256),
      caseSensitive,
      wholeWord,
      useRegex,
    },
    messages,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads persisted expanded directories on mount
  useEffect(() => {
    const initial = readExpandedDirectories(storageRoot);
    for (const dir of initial) {
      load(dir);
    }
  }, [load, storageRoot]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persists expanded directories for the current workspace
  useEffect(() => {
    writeExpandedDirectories(storageRoot, [...expandedDirs]);
  }, [expandedDirs, storageRoot]);

  const entryKinds = new Map<string, ProjectEntry["kind"]>();
  for (const entry of directoryEntries) {
    entryKinds.set(entry.path.replace(/\/+$/, ""), entry.kind);
  }

  const existingPathSet = new Set(entryKinds.keys());

  const treeRoots = buildExplorerTree(directoryEntries);
  const visibleRows = flattenVisibleTree(treeRoots, expandedDirs);

  const expandableDirectories = directoryEntries
    .filter((entry) => entry.kind === "directory" && !entry.ignored)
    .map((entry) => entry.path.replace(/\/+$/, ""));
  const allDirectoriesExpanded =
    expandableDirectories.length > 0 && expandableDirectories.every((dir) => expandedDirs.has(dir));

  const expandDirectory = useStableCallback((dirPath: string) => {
    const normalized = dirPath.replace(/\/+$/, "");
    if (!normalized) return;
    load(normalized);
    setExpandedDirs((current) => {
      if (current.has(normalized)) return current;
      const next = new Set(current);
      next.add(normalized);
      return next;
    });
  });

  const collapseDirectory = useStableCallback((dirPath: string) => {
    const normalized = dirPath.replace(/\/+$/, "");
    setExpandedDirs((current) => {
      if (!current.has(normalized)) return current;
      const next = new Set(current);
      next.delete(normalized);
      return next;
    });
  });

  const toggleDirectory = useStableCallback((dirPath: string) => {
    const normalized = dirPath.replace(/\/+$/, "");
    if (expandedDirs.has(normalized)) {
      collapseDirectory(normalized);
    } else {
      expandDirectory(normalized);
    }
  });

  const toggleAllDirectories = () => {
    if (allDirectoriesExpanded) {
      setExpandedDirs(new Set());
      return;
    }
    const next = new Set<string>(expandedDirs);
    for (const dir of expandableDirectories) {
      next.add(dir);
      load(dir);
    }
    setExpandedDirs(next);
  };

  const handleRefresh = useStableCallback(() => {
    refresh();
    for (const dir of expandedDirs) {
      revalidate(dir);
    }
    if (trimmedQuery && !hostFolder) {
      pathSearch.refresh();
      contentSearch.refresh();
    }
    onRefreshSelectedFile?.();
  });

  useWorkspaceMutationRefresh({
    mutationId: workspaceMutationId,
    refresh: () => {
      refresh();
      for (const dir of expandedDirs) {
        revalidate(dir);
      }
      if (trimmedQuery && !hostFolder) {
        pathSearch.refresh();
        contentSearch.refresh();
      }
    },
    resourceKey: `files:${environmentId}:${cwd}`,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to panel find bus actions to focus the search input
  useEffect(() => {
    if (!answersPanelFind) return;
    return subscribePreviewAction((action: PreviewAction) => {
      if (action !== "find" || !searchInputRef.current?.getClientRects().length) return;
      searchInputRef.current.focus();
      searchInputRef.current.select();
    });
  }, [answersPanelFind]);

  const normalizedSelectedPath = selectedPath ? selectedPath.replace(/\/+$/, "") : null;
  const [handledRevealState, setHandledRevealState] = useState<{
    path: string;
    revealId: number;
  } | null>(null);
  if (
    normalizedSelectedPath !== null &&
    (handledRevealState?.path !== normalizedSelectedPath ||
      handledRevealState.revealId !== selectedPathRevealId)
  ) {
    setHandledRevealState({ path: normalizedSelectedPath, revealId: selectedPathRevealId });
    const ancestors = ancestorDirectoriesOf(normalizedSelectedPath);
    if (ancestors.length > 0) {
      setExpandedDirs((current) => {
        let changed = false;
        const next = new Set(current);
        for (const ancestor of ancestors) {
          if (!next.has(ancestor)) {
            next.add(ancestor);
            changed = true;
          }
        }
        return changed ? next : current;
      });
    }
    setSelectedPaths([normalizedSelectedPath]);
    setFocusedPath(normalizedSelectedPath);
  } else if (normalizedSelectedPath === null && handledRevealState !== null) {
    setHandledRevealState(null);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads ancestors and scrolls externally selected files into view
  useEffect(() => {
    if (!normalizedSelectedPath) {
      handledRevealRef.current = null;
      return;
    }
    const handled = handledRevealRef.current;
    if (handled?.path === normalizedSelectedPath && handled.revealId === selectedPathRevealId) {
      return;
    }
    handledRevealRef.current = { path: normalizedSelectedPath, revealId: selectedPathRevealId };
    const controller = new AbortController();
    void loadFileAncestors(normalizedSelectedPath, load, { signal: controller.signal });
    requestAnimationFrame(() => {
      const container = treeContainerRef.current;
      if (!container) return;
      const row = container.querySelector<HTMLElement>(
        `[data-item-path="${CSS.escape(normalizedSelectedPath)}"]`,
      );
      row?.scrollIntoView({ block: "nearest" });
    });
    return () => {
      controller.abort();
    };
  }, [load, normalizedSelectedPath, selectedPathRevealId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses and selects inline create/rename input
  useEffect(() => {
    if (!inlineAction) return;
    const input = inlineInputRef.current;
    if (!input) return;
    input.focus();
    if (inlineAction.kind === "rename") {
      const name = basenameOf(inlineAction.targetPath);
      input.setSelectionRange(0, filenameStemEndIndex(name, inlineAction.targetKind));
    } else {
      input.select();
    }
  }, [inlineAction]);

  const beginCreateFile = useStableCallback((explicitParentDir?: string) => {
    if (!canWriteFiles) return;
    const parentDir =
      explicitParentDir ??
      resolveTargetParentDirectory(focusedPath ?? selectedPaths[0] ?? selectedPath, entryKinds);
    if (parentDir) expandDirectory(parentDir);
    setInlineAction({ kind: "create-file", parentDir });
    setInlineInputValue("");
    setInlineError(null);
  });

  const beginCreateFolder = useStableCallback((explicitParentDir?: string) => {
    if (!canWriteFiles) return;
    const parentDir =
      explicitParentDir ??
      resolveTargetParentDirectory(focusedPath ?? selectedPaths[0] ?? selectedPath, entryKinds);
    if (parentDir) expandDirectory(parentDir);
    setInlineAction({ kind: "create-folder", parentDir });
    setInlineInputValue("");
    setInlineError(null);
  });

  const beginRename = useStableCallback((targetPath: string, targetKind: ProjectEntry["kind"]) => {
    if (!canWriteFiles) return;
    const normalized = targetPath.replace(/\/+$/, "");
    if (!normalized) return;
    setInlineAction({
      kind: "rename",
      targetPath: normalized,
      targetKind,
      parentDir: parentDirectoryOf(normalized),
    });
    setInlineInputValue(basenameOf(normalized));
    setInlineError(null);
  });

  const cancelInlineAction = () => {
    setInlineAction(null);
    setInlineInputValue("");
    setInlineError(null);
    setInlineSubmitting(false);
  };

  const refreshDirectoriesAfterMutation = useStableCallback((dirs: ReadonlyArray<string>) => {
    refresh();
    const seen = new Set<string>();
    for (const dir of dirs) {
      const normalized = dir.replace(/\/+$/, "");
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      revalidate(normalized);
    }
    onRefreshSelectedFile?.();
  });

  const submitInlineAction = () => {
    if (!inlineAction || inlineSubmitting) return;
    const nextPath = joinExplorerRelativePath(inlineAction.parentDir, inlineInputValue);
    if (!nextPath) {
      setInlineError(gt`Enter a valid relative name without ".." segments.`);
      return;
    }
    if (inlineAction.kind === "rename" && nextPath === inlineAction.targetPath) {
      cancelInlineAction();
      return;
    }
    const action = inlineAction;
    setInlineSubmitting(true);
    setInlineError(null);
    void settlePromise(async () => {
      if (action.kind === "create-file") {
        const result = await runAtomCommand(appAtomRegistry, projectEnvironment.writeFile, {
          environmentId,
          input: { cwd, relativePath: nextPath, contents: "" },
        });
        setInlineSubmitting(false);
        if (isAtomCommandInterrupted(result)) return;
        if (AsyncResult.isFailure(result)) {
          setInlineError(
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Failed to create file.`,
          );
          return;
        }
        cancelInlineAction();
        const createdParent = parentDirectoryOf(result.value.relativePath);
        refreshDirectoriesAfterMutation([action.parentDir, createdParent]);
        onOpenFile(panelPath(result.value.relativePath));
        return;
      }
      if (action.kind === "create-folder") {
        const result = await runAtomCommand(appAtomRegistry, projectEnvironment.createDirectory, {
          environmentId,
          input: { cwd, relativePath: nextPath },
        });
        setInlineSubmitting(false);
        if (isAtomCommandInterrupted(result)) return;
        if (AsyncResult.isFailure(result)) {
          setInlineError(
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Failed to create folder.`,
          );
          return;
        }
        cancelInlineAction();
        const createdParent = parentDirectoryOf(result.value.relativePath);
        refreshDirectoriesAfterMutation([action.parentDir, createdParent]);
        expandDirectory(result.value.relativePath);
        return;
      }
      const result = await runAtomCommand(appAtomRegistry, projectEnvironment.renamePath, {
        environmentId,
        input: { cwd, fromRelativePath: action.targetPath, toRelativePath: nextPath },
      });
      setInlineSubmitting(false);
      if (isAtomCommandInterrupted(result)) return;
      if (AsyncResult.isFailure(result)) {
        setInlineError(
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Failed to rename.`,
        );
        return;
      }
      cancelInlineAction();
      const fromParent = parentDirectoryOf(action.targetPath);
      const toParent = parentDirectoryOf(result.value.toRelativePath);
      refreshDirectoriesAfterMutation([fromParent, toParent]);
      if (selectedPath === action.targetPath && action.targetKind === "file") {
        onOpenFile(panelPath(result.value.toRelativePath));
      }
    });
  };

  const confirmAndDeletePaths = useStableCallback((targets: ReadonlyArray<string>) => {
    if (!canWriteFiles || targets.length === 0) return;
    const normalizedTargets = [
      ...new Set(targets.map((p) => p.replace(/\/+$/, "")).filter(Boolean)),
    ];
    if (normalizedTargets.length === 0) return;
    const api = readLocalApi();
    const prompt =
      normalizedTargets.length === 1
        ? (() => {
            const single = normalizedTargets[0]!;
            const label = basenameOf(single);
            const kind = entryKinds.get(single) ?? "file";
            return kind === "directory"
              ? gt`Delete folder "${{ label }}"?\nThis will permanently delete "${{ path: single }}" and all of its contents.`
              : gt`Delete file "${{ label }}"?\nThis will permanently delete "${{ path: single }}".`;
          })()
        : gt`Delete ${{ count: normalizedTargets.length }} selected items?\nThis will permanently delete them from disk.`;
    void settlePromise(async () => {
      const confirmed = api ? await api.dialogs.confirm(prompt, { variant: "destructive" }) : true;
      if (!confirmed) return;
      const parentsToRevalidate: string[] = [];
      for (const target of normalizedTargets) {
        const result = await runAtomCommand(appAtomRegistry, projectEnvironment.deletePath, {
          environmentId,
          input: { cwd, relativePath: target },
        });
        if (isAtomCommandInterrupted(result)) return;
        if (AsyncResult.isFailure(result)) {
          toastManager.add({
            type: "error",
            title: gt`Failed to delete`,
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
          });
          continue;
        }
        parentsToRevalidate.push(parentDirectoryOf(target));
      }
      setSelectedPaths([]);
      refreshDirectoriesAfterMutation(parentsToRevalidate);
    });
  });

  const movePathsIntoDirectory = useStableCallback(
    (sourcePaths: ReadonlyArray<string>, targetDir: string) => {
      if (!canWriteFiles) return;
      const movable = sourcePaths.filter((source) => canMoveExplorerPath(source, targetDir));
      if (movable.length === 0) return;
      void settlePromise(async () => {
        const dirsToRevalidate = [targetDir];
        let movedSelectedTo: string | null = null;
        for (const source of movable) {
          const dest = movedExplorerPath(source, targetDir);
          const result = await runAtomCommand(appAtomRegistry, projectEnvironment.renamePath, {
            environmentId,
            input: { cwd, fromRelativePath: source, toRelativePath: dest },
          });
          if (isAtomCommandInterrupted(result)) return;
          if (AsyncResult.isFailure(result)) {
            toastManager.add({
              type: "error",
              title: gt`Failed to move "${{ name: basenameOf(source) }}"`,
              description:
                thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
            });
            continue;
          }
          dirsToRevalidate.push(parentDirectoryOf(source));
          if (selectedPath === source && entryKinds.get(source) === "file") {
            movedSelectedTo = result.value.toRelativePath;
          }
        }
        if (targetDir) expandDirectory(targetDir);
        refreshDirectoriesAfterMutation(dirsToRevalidate);
        if (movedSelectedTo) {
          onOpenFile(panelPath(movedSelectedTo));
        }
      });
    },
  );

  const pasteClipboardInto = useStableCallback((targetDir: string) => {
    if (!canWriteFiles || !clipboard || clipboard.paths.length === 0) return;
    if (clipboard.mode === "cut") {
      movePathsIntoDirectory(clipboard.paths, targetDir);
      setClipboard(null);
      return;
    }
    // Copy mode: read file contents and write duplicates into targetDir.
    void settlePromise(async () => {
      const dirsToRevalidate = [targetDir];
      let copiedCount = 0;
      for (const source of clipboard.paths) {
        if (entryKinds.get(source) === "directory") continue;
        const readResult = await executeAtomQuery(
          appAtomRegistry,
          projectEnvironment.readFile({
            environmentId,
            input: { cwd, relativePath: source },
          }),
          { label: "Read file to copy", reportFailure: false, refresh: true },
        );
        if (isAtomCommandInterrupted(readResult)) return;
        if (AsyncResult.isFailure(readResult)) {
          toastManager.add({
            type: "error",
            title: gt`Failed to copy "${{ name: basenameOf(source) }}"`,
            description:
              thrownErrorMessage(squashAtomCommandFailure(readResult), m) ?? gt`An error occurred.`,
          });
          continue;
        }
        const dest = uniqueDuplicatePath(source, targetDir, existingPathSet);
        const writeResult = await runAtomCommand(appAtomRegistry, projectEnvironment.writeFile, {
          environmentId,
          input: { cwd, relativePath: dest, contents: readResult.value.contents },
        });
        if (isAtomCommandInterrupted(writeResult)) return;
        if (AsyncResult.isFailure(writeResult)) {
          toastManager.add({
            type: "error",
            title: gt`Failed to paste "${{ name: basenameOf(dest) }}"`,
            description:
              thrownErrorMessage(squashAtomCommandFailure(writeResult), m) ??
              gt`An error occurred.`,
          });
          continue;
        }
        copiedCount += 1;
      }
      if (copiedCount > 0) {
        if (targetDir) expandDirectory(targetDir);
        refreshDirectoriesAfterMutation(dirsToRevalidate);
      }
    });
  });

  const importExternalDropInto = useStableCallback(
    (dataTransfer: DataTransfer, targetDir: string) => {
      if (!canWriteFiles) return;
      void settlePromise(async () => {
        const dropped = await collectDroppedExternalEntries(dataTransfer, targetDir);
        if (dropped.length === 0) return;
        let writtenCount = 0;
        let failedCount = 0;
        const dirsToRevalidate = [targetDir];
        for (const item of dropped) {
          if (item.kind === "directory") {
            const result = await runAtomCommand(
              appAtomRegistry,
              projectEnvironment.createDirectory,
              {
                environmentId,
                input: { cwd, relativePath: item.relativePath },
              },
            );
            if (isAtomCommandInterrupted(result)) return;
            if (AsyncResult.isFailure(result)) {
              failedCount += 1;
            } else {
              dirsToRevalidate.push(parentDirectoryOf(item.relativePath));
            }
            continue;
          }
          if (!item.file) continue;
          try {
            const contents = await readDroppedFileAsBase64(item.file);
            const result = await runAtomCommand(appAtomRegistry, projectEnvironment.writeFile, {
              environmentId,
              input: { cwd, relativePath: item.relativePath, contents, encoding: "base64" },
            });
            if (isAtomCommandInterrupted(result)) return;
            if (AsyncResult.isFailure(result)) {
              failedCount += 1;
            } else {
              writtenCount += 1;
              dirsToRevalidate.push(parentDirectoryOf(item.relativePath));
            }
          } catch {
            failedCount += 1;
          }
        }
        if (targetDir) expandDirectory(targetDir);
        refreshDirectoriesAfterMutation(dirsToRevalidate);
        if (writtenCount > 0) {
          toastManager.add({
            type: "success",
            title:
              writtenCount === 1
                ? gt`Added 1 file to workspace`
                : gt`Added ${{ count: writtenCount }} files to workspace`,
          });
        }
        if (failedCount > 0) {
          toastManager.add({
            type: "error",
            title: gt`Could not import ${{ count: failedCount }} item(s)`,
          });
        }
      });
    },
  );

  const clearDragHoverState = () => {
    setDragOverDir(null);
    dragHoverTargetRef.current = null;
    if (dragHoverExpandTimerRef.current !== null) {
      window.clearTimeout(dragHoverExpandTimerRef.current);
      dragHoverExpandTimerRef.current = null;
    }
  };

  const scheduleHoverExpand = (dirPath: string) => {
    if (!dirPath || expandedDirs.has(dirPath)) return;
    if (dragHoverTargetRef.current === dirPath) return;
    dragHoverTargetRef.current = dirPath;
    if (dragHoverExpandTimerRef.current !== null) {
      window.clearTimeout(dragHoverExpandTimerRef.current);
    }
    dragHoverExpandTimerRef.current = window.setTimeout(() => {
      dragHoverExpandTimerRef.current = null;
      expandDirectory(dirPath);
    }, DRAG_HOVER_EXPAND_DELAY_MS);
  };

  const handleRowDragStart = (event: ReactDragEvent, node: ExplorerTreeNode) => {
    const dragged = selectedPaths.includes(node.path) ? selectedPaths : [node.path];
    internalDragPathsRef.current = dragged;
    event.dataTransfer.effectAllowed = "copyMove";
    event.dataTransfer.setData(INTERNAL_EXPLORER_DRAG_TYPE, JSON.stringify(dragged));
    const mentions = dragged
      .map((path) => composerMentionFromTreePath(panelPath(path)))
      .filter((mention): mention is string => mention !== null);
    if (mentions.length > 0) {
      event.dataTransfer.setData(COMPOSER_MENTION_DRAG_TYPE, mentions.join(" "));
    }
  };

  const handleDragEnd = () => {
    internalDragPathsRef.current = [];
    clearDragHoverState();
  };

  const isExternalFileDrag = (dataTransfer: DataTransfer): boolean =>
    dataTransfer.types.includes("Files") && internalDragPathsRef.current.length === 0;

  const canAcceptDropInto = (dataTransfer: DataTransfer, targetDir: string): boolean => {
    if (!canWriteFiles) return false;
    if (isExternalFileDrag(dataTransfer)) return true;
    const dragged = internalDragPathsRef.current;
    if (dragged.length === 0) return false;
    return dragged.some((source) => canMoveExplorerPath(source, targetDir));
  };

  const handleTargetDragOver = (event: ReactDragEvent, targetDir: string) => {
    if (!canAcceptDropInto(event.dataTransfer, targetDir)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = isExternalFileDrag(event.dataTransfer) ? "copy" : "move";
    if (dragOverDir !== targetDir) {
      setDragOverDir(targetDir);
    }
    scheduleHoverExpand(targetDir);
  };

  const handleTargetDrop = (event: ReactDragEvent, targetDir: string) => {
    if (!canAcceptDropInto(event.dataTransfer, targetDir)) return;
    event.preventDefault();
    event.stopPropagation();
    const external = isExternalFileDrag(event.dataTransfer);
    const dragged = [...internalDragPathsRef.current];
    internalDragPathsRef.current = [];
    clearDragHoverState();

    if (external) {
      importExternalDropInto(event.dataTransfer, targetDir);
      return;
    }
    movePathsIntoDirectory(dragged, targetDir);
  };

  const showRowContextMenu = (event: ReactMouseEvent, node: ExplorerTreeNode) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();

    const relativePath = node.path;
    const isDirectory = node.kind === "directory";
    const targetParentDir = isDirectory ? relativePath : parentDirectoryOf(relativePath);
    const mention = serializeComposerFileLink(panelPath(relativePath));
    const position = { x: event.clientX, y: event.clientY };
    const source = contextMenuSourceOf(event);
    const fileTarget = {
      environmentId,
      filePath: relativePath,
      workspaceRoot: cwd,
      isDirectory,
    };
    const fileMenuItems = fileContextMenu.buildItems(fileTarget);
    const canOpenPreview =
      onOpenFilePreview !== undefined && !isDirectory && isMarkdownPreviewFile(relativePath);
    const actionTargets = selectedPaths.includes(relativePath) ? selectedPaths : [relativePath];

    void settlePromise(async () => {
      const clicked = await api.contextMenu.show(
        [
          ...(canWriteFiles
            ? [
                { id: "new-file", label: gt`New file…` },
                { id: "new-folder", label: gt`New folder…` },
              ]
            : []),
          ...(canOpenPreview ? [{ id: "open-preview", label: gt`Open preview` }] : []),
          ...fileMenuItems,
          ...(downloadFile && !isDirectory
            ? [{ id: "download", label: gt({ context: "verb, saves a file" })`Download` }]
            : []),
          ...(canWriteFiles
            ? [
                { id: "cut", label: gt`Cut` },
                { id: "copy", label: gt`Copy` },
                ...(clipboard ? [{ id: "paste", label: gt`Paste` }] : []),
              ]
            : []),
          { id: "copy-path", label: gt`Copy path` },
          { id: "copy-relative-path", label: gt`Copy relative path` },
          { id: "copy-mention", label: gt`Copy mention` },
          { id: "add-to-chat", label: gt`Add to chat` },
          ...(canWriteFiles
            ? [
                { id: "rename", label: gt`Rename…` },
                { id: "delete", label: gt`Delete`, destructive: true },
              ]
            : []),
        ],
        position,
        source,
      );
      if (clicked === null) return;
      if (clicked === "new-file") {
        beginCreateFile(targetParentDir);
        return;
      }
      if (clicked === "new-folder") {
        beginCreateFolder(targetParentDir);
        return;
      }
      if (clicked === "cut") {
        setClipboard({ mode: "cut", paths: actionTargets });
        return;
      }
      if (clicked === "copy") {
        setClipboard({ mode: "copy", paths: actionTargets });
        return;
      }
      if (clicked === "paste") {
        pasteClipboardInto(targetParentDir);
        return;
      }
      if (clicked === "rename") {
        beginRename(relativePath, node.kind);
        return;
      }
      if (clicked === "delete") {
        confirmAndDeletePaths(actionTargets);
        return;
      }
      const isFileMenuAction =
        fileMenuItems.some((entry) => entry.id === clicked) || clicked.startsWith("editor:");
      if (isFileMenuAction) {
        await fileContextMenu.activate(clicked as FileContextMenuAction, fileTarget);
        return;
      }
      if (clicked === "open-preview") {
        onOpenFilePreview?.(panelPath(relativePath));
        return;
      }
      if (clicked === "download") {
        downloadFile?.(cwd, relativePath);
        return;
      }
      if (
        clicked === "copy-path" ||
        clicked === "copy-relative-path" ||
        clicked === "copy-mention"
      ) {
        const textToCopy =
          clicked === "copy-path"
            ? joinHostPath(cwd, relativePath)
            : clicked === "copy-relative-path"
              ? relativePath
              : mention;
        try {
          await writeTextToClipboard(textToCopy);
        } catch (err) {
          toastManager.add({
            type: "error",
            title: gt`Could not copy`,
            description: err instanceof Error ? err.message : gt`An error occurred.`,
          });
        }
        return;
      }
      if (clicked === "add-to-chat") {
        const composer = composerRef?.current;
        if (!composer) {
          toastManager.add({
            type: "error",
            title: gt`Unable to add to chat`,
            description: gt`Open a chat for this project and try again.`,
          });
          return;
        }
        const inserted = composer.insertTextAtEnd(`${mention} `, { ensureLeadingBoundary: true });
        if (!inserted) {
          toastManager.add({
            type: "error",
            title: gt`Unable to add to chat`,
            description: gt`The chat isn't ready to accept input right now.`,
          });
        }
      }
    });
  };

  const showEmptySpaceContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    const api = readLocalApi();
    if (!api || !canWriteFiles) return;
    if (
      event.target instanceof Element &&
      event.target.closest("[data-item-path], input, textarea, button")
    ) {
      return;
    }
    event.preventDefault();
    const position = { x: event.clientX, y: event.clientY };
    const source = contextMenuSourceOf(event);
    void settlePromise(async () => {
      const clicked = await api.contextMenu.show(
        [
          { id: "new-file", label: gt`New file…` },
          { id: "new-folder", label: gt`New folder…` },
          ...(clipboard ? [{ id: "paste", label: gt`Paste` }] : []),
          { id: "refresh", label: gt`Refresh files` },
        ],
        position,
        source,
      );
      if (clicked === "new-file") beginCreateFile("");
      else if (clicked === "new-folder") beginCreateFolder("");
      else if (clicked === "paste") pasteClipboardInto("");
      else if (clicked === "refresh") handleRefresh();
    });
  };

  const handleRowClick = (event: ReactMouseEvent, node: ExplorerTreeNode, rowIndex: number) => {
    const isMod = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
    if (event.shiftKey && focusedPath) {
      const anchorIndex = visibleRows.findIndex((row) => row.node.path === focusedPath);
      if (anchorIndex >= 0) {
        const start = Math.min(anchorIndex, rowIndex);
        const end = Math.max(anchorIndex, rowIndex);
        setSelectedPaths(visibleRows.slice(start, end + 1).map((row) => row.node.path));
        return;
      }
    }
    if (isMod) {
      setSelectedPaths((current) =>
        current.includes(node.path)
          ? current.filter((item) => item !== node.path)
          : [...current, node.path],
      );
      setFocusedPath(node.path);
      return;
    }

    setSelectedPaths([node.path]);
    setFocusedPath(node.path);
    if (node.kind === "directory") {
      toggleDirectory(node.path);
    } else {
      onOpenFile(panelPath(node.path));
    }
  };

  const handlePanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const isMod = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
    if (isMod && !event.altKey && event.key.toLowerCase() === "f") {
      event.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
      return;
    }

    const target = event.target;
    const inInput =
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
    if (inInput) return;

    if (trimmedQuery) return;

    const currentIndex = visibleRows.findIndex((row) => row.node.path === focusedPath);
    const currentRow = currentIndex >= 0 ? visibleRows[currentIndex] : undefined;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      const nextRow = visibleRows[Math.min(visibleRows.length - 1, currentIndex + 1)];
      if (nextRow) {
        setFocusedPath(nextRow.node.path);
        setSelectedPaths([nextRow.node.path]);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const prevRow = visibleRows[Math.max(0, currentIndex - 1)];
      if (prevRow) {
        setFocusedPath(prevRow.node.path);
        setSelectedPaths([prevRow.node.path]);
      }
      return;
    }
    if (event.key === "ArrowRight" && currentRow) {
      event.preventDefault();
      if (currentRow.node.kind === "directory") {
        if (!currentRow.isExpanded) {
          expandDirectory(currentRow.node.path);
        } else if (visibleRows[currentIndex + 1]) {
          const child = visibleRows[currentIndex + 1]!;
          setFocusedPath(child.node.path);
          setSelectedPaths([child.node.path]);
        }
      }
      return;
    }
    if (event.key === "ArrowLeft" && currentRow) {
      event.preventDefault();
      if (currentRow.node.kind === "directory" && currentRow.isExpanded) {
        collapseDirectory(currentRow.node.path);
      } else if (currentRow.node.parentPath) {
        setFocusedPath(currentRow.node.parentPath);
        setSelectedPaths([currentRow.node.parentPath]);
      }
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && currentRow) {
      event.preventDefault();
      if (currentRow.node.kind === "directory") {
        toggleDirectory(currentRow.node.path);
      } else {
        onOpenFile(panelPath(currentRow.node.path));
      }
      return;
    }

    if (!canWriteFiles) return;

    if (event.key === "F2" && !event.altKey && !event.ctrlKey && !event.metaKey && currentRow) {
      event.preventDefault();
      beginRename(currentRow.node.path, currentRow.node.kind);
      return;
    }
    const isDeleteShortcut =
      event.key === "Delete" ||
      (isMacPlatform(navigator.platform) && event.metaKey && event.key === "Backspace");
    if (isDeleteShortcut && !event.altKey && !event.shiftKey && selectedPaths.length > 0) {
      event.preventDefault();
      confirmAndDeletePaths(selectedPaths);
      return;
    }
    if (
      isMod &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "x" &&
      selectedPaths.length > 0
    ) {
      event.preventDefault();
      setClipboard({ mode: "cut", paths: selectedPaths });
      return;
    }
    if (
      isMod &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "c" &&
      selectedPaths.length > 0
    ) {
      event.preventDefault();
      setClipboard({ mode: "copy", paths: selectedPaths });
      return;
    }
    if (isMod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "v" && clipboard) {
      event.preventDefault();
      const targetDir = resolveTargetParentDirectory(
        focusedPath ?? selectedPaths[0] ?? selectedPath,
        entryKinds,
      );
      pasteClipboardInto(targetDir);
    }
  };

  const renderInlineCreateRow = (depth: number, kind: "create-file" | "create-folder") => (
    <form
      key={`inline-create:${kind}`}
      data-explorer-inline-form={kind}
      className="flex flex-col gap-0.5 py-0.5 pr-2"
      style={{ paddingLeft: `${8 + depth * INDENT_STEP_PX}px` }}
      onSubmit={(event) => {
        event.preventDefault();
        submitInlineAction();
      }}
    >
      <div className="flex items-center gap-1">
        <FileExplorerIcon
          name={inlineInputValue || (kind === "create-folder" ? "folder" : "file")}
          kind={kind === "create-folder" ? "directory" : "file"}
        />
        <InputGroup className="h-6 min-w-0 flex-1">
          <InputGroupInput
            ref={inlineInputRef}
            type="text"
            size="sm"
            value={inlineInputValue}
            disabled={inlineSubmitting}
            aria-label={kind === "create-file" ? gt`New file path` : gt`New folder path`}
            placeholder={kind === "create-file" ? gt`filename.ts` : gt`folder-name`}
            spellCheck={false}
            onChange={(event) => {
              setInlineInputValue(event.target.value);
              if (inlineError) setInlineError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                cancelInlineAction();
              }
            }}
          />
        </InputGroup>
        <Button
          type="submit"
          size="icon-xs"
          variant="ghost"
          disabled={inlineSubmitting}
          aria-label={gt`Confirm`}
        >
          <CheckIcon className="size-3" />
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={inlineSubmitting}
          aria-label={gt`Cancel`}
          onClick={cancelInlineAction}
        >
          <XIcon className="size-3" />
        </Button>
      </div>
      {inlineError ? <p className="pl-5 text-2xs text-destructive">{inlineError}</p> : null}
    </form>
  );

  // Search results (filename matches + full-text keyword matches)
  const fileSearchMatches = !trimmedQuery
    ? []
    : hostFolder
      ? directoryEntries.filter((entry) =>
          entry.path.toLowerCase().includes(trimmedQuery.toLowerCase()),
        )
      : pathSearch.entries;

  const contentMatches = hostFolder ? [] : contentSearch.matches;
  const searchPending = !hostFolder && (pathSearch.isPending || contentSearch.isPending);
  const searchError = error ?? pathSearch.error ?? contentSearch.error;
  const hasAnySearchMatches = fileSearchMatches.length > 0 || contentMatches.length > 0;
  const cutPathSet = new Set(clipboard?.mode === "cut" ? clipboard.paths : []);

  return (
    <div
      className="flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden bg-background select-none"
      data-file-browser-panel={`${environmentId}:${cwd}`}
      data-panel-find-responder={answersPanelFind ? "" : undefined}
      onContextMenu={showEmptySpaceContextMenu}
      onKeyDown={handlePanelKeyDown}
    >
      <div
        className="flex h-8 min-h-8 min-w-0 w-full shrink-0 items-center justify-between gap-1 border-b border-border/60 bg-background px-2"
        data-explorer-section-header
      >
        <div className="flex min-w-0 items-center gap-1">
          {headerStart}
          <span className="truncate text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            {projectName}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {canWriteFiles ? (
            <>
              <SharedTooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`New file`}
                    data-explorer-new-file
                    onClick={() => beginCreateFile()}
                  />
                }
                label={gt`New file`}
              >
                <FilePlusIcon className="size-3.5" />
              </SharedTooltipTrigger>
              <SharedTooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`New folder`}
                    data-explorer-new-folder
                    onClick={() => beginCreateFolder()}
                  />
                }
                label={gt`New folder`}
              >
                <FolderPlusIcon className="size-3.5" />
              </SharedTooltipTrigger>
            </>
          ) : null}
          <RefreshFilesButton isPending={isPending} onRefresh={handleRefresh} />
          {expandableDirectories.length > 0 && !hostFolder ? (
            <SharedTooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={
                    allDirectoriesExpanded ? gt`Collapse all folders` : gt`Expand all folders`
                  }
                  onClick={toggleAllDirectories}
                />
              }
              label={allDirectoriesExpanded ? gt`Collapse all folders` : gt`Expand all folders`}
            >
              {allDirectoriesExpanded ? (
                <ChevronsDownUpIcon className="size-3.5" />
              ) : (
                <ChevronsUpDownIcon className="size-3.5" />
              )}
            </SharedTooltipTrigger>
          ) : null}
        </div>
      </div>

      {/* Search bar kept in the exact same position right above the file explorer's contents (no second sidebar). */}
      <div
        className="flex h-9 min-h-9 min-w-0 w-full shrink-0 items-center gap-1 border-b border-border/60 bg-background px-2"
        data-surface-subheader
      >
        <FileSearchField
          ref={searchInputRef}
          name="project-files-search"
          ariaLabel={gt`Search ${{ projectName }} files and contents`}
          value={query}
          onValueChange={setQuery}
          onClose={() => setQuery("")}
          caseSensitive={caseSensitive}
          wholeWord={wholeWord}
          useRegex={useRegex}
          showContentOptions={!hostFolder}
          onToggleCaseSensitive={() => setCaseSensitive((v) => !v)}
          onToggleWholeWord={() => setWholeWord((v) => !v)}
          onToggleUseRegex={() => setUseRegex((v) => !v)}
        />
      </div>

      {searchError ? (
        <button
          type="button"
          onClick={handleRefresh}
          className="p-3 text-left text-xs leading-relaxed text-destructive"
        >
          {gt`${{ error: searchError }} Click to retry.`}
        </button>
      ) : null}

      {trimmedQuery && contentSearch.regexFallbackError ? (
        <div className="border-b border-border/40 px-3 py-1 text-2xs text-warning-foreground">
          {contentSearch.regexFallbackError}
        </div>
      ) : null}

      {trimmedQuery ? (
        <div
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto py-1"
          data-explorer-search-results
        >
          {searchPending && !hasAnySearchMatches ? (
            <div role="status" className="px-3 py-2 text-xs text-muted-foreground">
              <T>Searching…</T>
            </div>
          ) : null}
          {!searchPending && !hasAnySearchMatches && !searchError ? (
            <div role="status" className="px-3 py-4 text-xs text-muted-foreground">
              <T>No matching files or text.</T>
            </div>
          ) : null}
          {fileSearchMatches.length > 0 ? (
            <div className="mb-1 flex min-w-0 flex-col">
              <div className="px-2.5 py-1 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
                <T>Files</T> ({fileSearchMatches.length})
              </div>
              {fileSearchMatches.map((entry) => {
                const normalized = entry.path.replace(/\/+$/, "");
                const name = basenameOf(normalized);
                const dir = parentDirectoryOf(normalized);
                return (
                  <SharedTooltipTrigger
                    key={normalized}
                    label={normalized}
                    render={
                      <button
                        type="button"
                        role="treeitem"
                        data-item-path={entry.kind === "directory" ? `${normalized}/` : normalized}
                        onClick={() => {
                          if (entry.kind === "file") {
                            onOpenFile(panelPath(normalized));
                          } else {
                            setQuery("");
                            expandDirectory(normalized);
                          }
                        }}
                        className="flex h-6 w-full min-w-0 items-center gap-1.5 px-2.5 text-left text-xs hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
                      />
                    }
                  >
                    <FileExplorerIcon name={name} kind={entry.kind} />
                    <span className="min-w-0 truncate text-foreground">{name}</span>
                    {dir ? (
                      <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground/80">
                        {dir}
                      </span>
                    ) : null}
                  </SharedTooltipTrigger>
                );
              })}
            </div>
          ) : null}
          {contentMatches.length > 0 ? (
            <div className="flex min-w-0 flex-col">
              <div className="px-2.5 py-1 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
                <T>Matches in files</T> ({contentMatches.length}
                {contentSearch.truncated ? "+" : ""})
              </div>
              <ExplorerContentSearchResults
                matches={contentMatches}
                resolvedTheme={resolvedTheme}
                onOpenMatch={(path, lineNumber) => onOpenFile(panelPath(path), lineNumber)}
              />
            </div>
          ) : null}
          {(pathSearch.truncated || contentSearch.truncated) && !searchPending ? (
            <div className="px-3 py-1.5 text-2xs text-muted-foreground">
              <T>More matches available. Refine your search.</T>
            </div>
          ) : null}
        </div>
      ) : (
        <div
          ref={treeContainerRef}
          role="tree"
          tabIndex={0}
          aria-label={gt`${{ projectName }} files`}
          aria-multiselectable="true"
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto py-1 focus-visible:outline-none",
            dragOverDir === "" && "bg-primary/5 ring-1 ring-inset ring-primary/50",
          )}
          onDragOver={(event) => handleTargetDragOver(event, "")}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
            clearDragHoverState();
          }}
          onDrop={(event) => handleTargetDrop(event, "")}
        >
          {!ready ? (
            <div role="status" className="px-3 py-1 text-xs text-muted-foreground">
              <T>Loading files…</T>
            </div>
          ) : null}

          {inlineAction &&
          (inlineAction.kind === "create-file" || inlineAction.kind === "create-folder") &&
          inlineAction.parentDir === ""
            ? renderInlineCreateRow(0, inlineAction.kind)
            : null}

          {visibleRows.map(({ node, isExpanded }, rowIndex) => {
            const isSelected = selectedPaths.includes(node.path);
            const isActiveFile = selectedPath === node.path;
            const isCut = cutPathSet.has(node.path);
            const isRenamingThis =
              inlineAction?.kind === "rename" && inlineAction.targetPath === node.path;
            const targetDirForRow = node.kind === "directory" ? node.path : node.parentPath;
            const isDropHighlighted = node.kind === "directory" && dragOverDir === node.path;

            return (
              <div key={node.path} className="flex flex-col">
                {isRenamingThis ? (
                  <form
                    data-explorer-inline-form="rename"
                    className="flex flex-col gap-0.5 py-0.5 pr-2"
                    style={{ paddingLeft: `${8 + node.depth * INDENT_STEP_PX}px` }}
                    onSubmit={(event) => {
                      event.preventDefault();
                      submitInlineAction();
                    }}
                  >
                    <div className="flex items-center gap-1">
                      <FileExplorerIcon name={inlineInputValue || node.name} kind={node.kind} />
                      <InputGroup className="h-6 min-w-0 flex-1">
                        <InputGroupInput
                          ref={inlineInputRef}
                          type="text"
                          size="sm"
                          value={inlineInputValue}
                          disabled={inlineSubmitting}
                          aria-label={gt`New name`}
                          spellCheck={false}
                          onChange={(event) => {
                            setInlineInputValue(event.target.value);
                            if (inlineError) setInlineError(null);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Escape") {
                              event.preventDefault();
                              event.stopPropagation();
                              cancelInlineAction();
                            }
                          }}
                        />
                      </InputGroup>
                      <Button
                        type="submit"
                        size="icon-xs"
                        variant="ghost"
                        disabled={inlineSubmitting}
                        aria-label={gt`Confirm`}
                      >
                        <CheckIcon className="size-3" />
                      </Button>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        disabled={inlineSubmitting}
                        aria-label={gt`Cancel`}
                        onClick={cancelInlineAction}
                      >
                        <XIcon className="size-3" />
                      </Button>
                    </div>
                    {inlineError ? (
                      <p className="pl-5 text-2xs text-destructive">{inlineError}</p>
                    ) : null}
                  </form>
                ) : (
                  <SharedTooltipTrigger
                    label={node.path}
                    render={
                      <div
                        role="treeitem"
                        aria-selected={isSelected || isActiveFile}
                        aria-expanded={node.kind === "directory" ? isExpanded : undefined}
                        data-item-path={node.kind === "directory" ? `${node.path}/` : node.path}
                        draggable
                        onClick={(event) => handleRowClick(event, node, rowIndex)}
                        onContextMenu={(event) => showRowContextMenu(event, node)}
                        onDragStart={(event) => handleRowDragStart(event, node)}
                        onDragEnd={handleDragEnd}
                        onDragOver={(event) => handleTargetDragOver(event, targetDirForRow)}
                        onDrop={(event) => handleTargetDrop(event, targetDirForRow)}
                        className={cn(
                          "group relative flex h-6 cursor-pointer items-center gap-1 pr-2 text-xs transition-colors",
                          isSelected || isActiveFile
                            ? "bg-accent text-accent-foreground"
                            : "text-foreground/90 hover:bg-accent/55",
                          node.ignored && "opacity-55",
                          isCut && "opacity-45",
                          isDropHighlighted && "bg-primary/15 ring-1 ring-inset ring-primary/70",
                        )}
                        style={{ paddingLeft: `${6 + node.depth * INDENT_STEP_PX}px` }}
                      />
                    }
                  >
                    {Array.from({ length: node.depth }, (_, guideIndex) => (
                      <span
                        key={guideIndex}
                        aria-hidden
                        className="pointer-events-none absolute top-0 bottom-0 w-px bg-border/40"
                        style={{ left: `${12 + guideIndex * INDENT_STEP_PX}px` }}
                      />
                    ))}
                    <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">
                      {node.kind === "directory" ? (
                        isExpanded ? (
                          <ChevronDownIcon className="size-3.5" />
                        ) : (
                          <ChevronRightIcon className="size-3.5" />
                        )
                      ) : null}
                    </span>
                    <FileExplorerIcon name={node.name} kind={node.kind} expanded={isExpanded} />
                    <span className="min-w-0 flex-1 truncate">{node.name}</span>
                  </SharedTooltipTrigger>
                )}

                {inlineAction &&
                (inlineAction.kind === "create-file" || inlineAction.kind === "create-folder") &&
                inlineAction.parentDir === node.path
                  ? renderInlineCreateRow(node.depth + 1, inlineAction.kind)
                  : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
