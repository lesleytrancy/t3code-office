const activeDragCountByDocument = new WeakMap<Document, number>();

/**
 * Suppresses text selection, locks the body cursor, and disables pointer events on
 * iframes/webviews while a workspace drag or resize is active so embedded pages
 * cannot steal pointermove/pointerup or leave a stuck resize cursor behind.
 */
export function beginPointerDragGuard(ownerDocument: Document, cursor: string): () => void {
  const count = (activeDragCountByDocument.get(ownerDocument) ?? 0) + 1;
  activeDragCountByDocument.set(ownerDocument, count);
  ownerDocument.documentElement.dataset.workspacePointerDrag = "true";
  ownerDocument.body.style.userSelect = "none";
  ownerDocument.body.style.cursor = cursor;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const remaining = Math.max(0, (activeDragCountByDocument.get(ownerDocument) ?? 1) - 1);
    if (remaining === 0) {
      activeDragCountByDocument.delete(ownerDocument);
      delete ownerDocument.documentElement.dataset.workspacePointerDrag;
      ownerDocument.body.style.removeProperty("user-select");
      ownerDocument.body.style.removeProperty("cursor");
    } else {
      activeDragCountByDocument.set(ownerDocument, remaining);
    }
  };
}
