import type { ProjectContentMatch } from "@t3tools/contracts";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { HighlightedSearchLine } from "~/components/search/HighlightedSearchLine";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { basenameOf, parentDirectoryOf } from "./explorerActions";
import { FileExplorerIcon } from "./FileExplorerIcon";

interface ContentMatchGroup {
  readonly path: string;
  readonly matches: readonly ProjectContentMatch[];
}

function groupContentMatches(matches: readonly ProjectContentMatch[]): ContentMatchGroup[] {
  const grouped = new Map<string, ProjectContentMatch[]>();
  for (const match of matches) {
    const existing = grouped.get(match.path);
    if (existing) {
      existing.push(match);
    } else {
      grouped.set(match.path, [match]);
    }
  }
  return [...grouped.entries()].map(([path, fileMatches]) => ({ path, matches: fileMatches }));
}

export function ExplorerContentSearchResults({
  matches,
  resolvedTheme,
  onOpenMatch,
}: {
  readonly matches: readonly ProjectContentMatch[];
  readonly resolvedTheme: "light" | "dark";
  readonly onOpenMatch: (path: string, lineNumber: number) => void;
}) {
  const [collapsedFiles, setCollapsedFiles] = useState<ReadonlySet<string>>(() => new Set());
  const groups = groupContentMatches(matches);

  const toggleGroup = (path: string) => {
    setCollapsedFiles((current) => {
      const next = new Set(current);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  return (
    <div className="flex min-w-0 flex-col" data-explorer-content-search-results>
      {groups.map((group) => {
        const collapsed = collapsedFiles.has(group.path);
        const name = basenameOf(group.path);
        const dir = parentDirectoryOf(group.path);
        return (
          <div key={group.path} className="flex min-w-0 flex-col">
            <SharedTooltipTrigger
              label={group.path}
              render={
                <button
                  type="button"
                  onClick={() => toggleGroup(group.path)}
                  className="flex h-6 w-full min-w-0 items-center gap-1 px-2 text-left text-xs hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
                />
              }
            >
              {collapsed ? (
                <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <FileExplorerIcon name={name} kind="file" />
              <span className="min-w-0 truncate font-medium text-foreground">{name}</span>
              {dir ? (
                <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground/80">
                  {dir}
                </span>
              ) : null}
              <span className="ml-auto shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-3xs leading-none font-medium text-muted-foreground">
                {group.matches.length}
              </span>
            </SharedTooltipTrigger>
            {!collapsed ? (
              <div className="flex min-w-0 flex-col">
                {group.matches.map((match) => (
                  <SharedTooltipTrigger
                    key={`${match.path}:${match.lineNumber}:${match.matchRanges[0]?.start ?? 0}`}
                    label={`${match.path}:${match.lineNumber}`}
                    render={
                      <button
                        type="button"
                        onClick={() => onOpenMatch(match.path, match.lineNumber)}
                        className="flex w-full min-w-0 items-baseline gap-2 py-0.5 pr-2 pl-7 text-left font-mono text-2xs leading-5 hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
                        data-explorer-content-match={`${match.path}:${match.lineNumber}`}
                      />
                    }
                  >
                    <span className="w-8 shrink-0 text-right text-3xs text-muted-foreground/70 select-none">
                      {match.lineNumber}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-foreground/90">
                      <HighlightedSearchLine
                        match={match}
                        path={match.path}
                        theme={resolvedTheme}
                      />
                    </span>
                  </SharedTooltipTrigger>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
