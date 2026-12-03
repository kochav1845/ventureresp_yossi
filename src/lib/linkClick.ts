import type { MouseEvent } from 'react';

/**
 * Browser-style link behaviour for clickable fields that aren't real <a> tags:
 * a plain left click goes to the page in this tab, while a middle click (or
 * Ctrl/Cmd/Shift + click) opens it in a new tab.
 *
 * `url` must be the full in-app path, org slug included — window.open bypasses
 * the org-prefixing navigate wrappers.
 */
export function linkClickProps(url: string, go: (url: string) => void) {
  const openNewTab = () => window.open(url, '_blank', 'noopener,noreferrer');
  return {
    onClick: (e: MouseEvent) => {
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey || e.shiftKey) openNewTab();
      else go(url);
    },
    // Stop the browser's middle-button autoscroll so the click registers.
    onMouseDown: (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); },
    onAuxClick: (e: MouseEvent) => {
      if (e.button !== 1) return;
      e.preventDefault();
      e.stopPropagation();
      openNewTab();
    },
  };
}
