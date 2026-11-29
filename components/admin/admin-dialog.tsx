"use client";

import { type ReactNode, useId, useLayoutEffect, useRef } from "react";
import styles from "./admin.module.css";

export function AdminDialog({ title, busy = false, wide = false, close, children }: {
  title: string; busy?: boolean; wide?: boolean; close: () => void; children: ReactNode;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return <dialog ref={ref} className={wide ? styles.wideDialog : styles.dialog} aria-labelledby={titleId}
    onCancel={event => { if (busy) event.preventDefault(); }}
    onClose={event => { if (!event.currentTarget.open) close(); }}>
    <h1 id={titleId}>{title}</h1>
    {children}
  </dialog>;
}
