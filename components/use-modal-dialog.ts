"use client";

import { useEffect, useRef, type SyntheticEvent } from "react";

/** For dialogs that mount while open. The caller owns dismissal and any backdrop policy. */
export function useModalDialog(requestClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, []);

  function onCancel(event: SyntheticEvent<HTMLDialogElement>) {
    // React also delivers events from nested portals to their ancestors.
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    requestClose();
  }

  return { ref, onCancel };
}
