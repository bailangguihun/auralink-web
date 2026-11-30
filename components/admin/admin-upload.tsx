"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { type AdminClient } from "@/lib/admin-api";
import { errorMessage, isAbortError } from "@/lib/api";
import styles from "./admin.module.css";

type Queued = { file: File; state: "pending" | "uploaded" | "failed"; message?: string };

export function AdminUpload({ client, id, workbook, locked, imageCount, reviewStarted, disabled, refreshed, onBusy }: {
  client: AdminClient; id: string; workbook: string | null; locked: boolean; imageCount: number;
  reviewStarted: boolean; disabled: boolean; refreshed: () => Promise<void>; onBusy: (busy: boolean) => void;
}) {
  const [book, setBook] = useState<File>();
  const [queue, setQueue] = useState<Queued[]>([]);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const workbookInput = useRef<HTMLInputElement>(null);
  const imagesInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || busy) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    onBusy(true);
    setFailure("");
    setRefreshError("");
    try {
      if (book && !locked) {
        try {
          await client.uploadWorkbook(id, book, abort.signal);
          setBook(undefined);
          if (workbookInput.current) workbookInput.current.value = "";
        } catch (error) {
          if (isAbortError(error)) return;
          setFailure("Excel 上传失败 · " + errorMessage(error));
        }
      }
      // Workers share an index in the browser event loop. A failed upload
      // leaves its own file available for retry and never reuploads successes.
      const waiting = queue.map((item, index) => ({ item, index })).filter(({ item }) => item.state !== "uploaded");
      let imageFailed = false;
      let next = 0;
      const worker = async () => {
        while (next < waiting.length && !abort.signal.aborted) {
          const { item, index } = waiting[next++];
          let result: Queued = { file: item.file, state: "uploaded" };
          try {
            await client.uploadImage(id, item.file, abort.signal);
          } catch (error) {
            if (isAbortError(error)) return;
            imageFailed = true;
            result = { file: item.file, state: "failed", message: errorMessage(error) };
          }
          setQueue(value => value.map((old, position) => position === index ? result : old));
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, waiting.length) }, worker));
      if (!abort.signal.aborted && waiting.length && !imageFailed && imagesInput.current) imagesInput.current.value = "";
      if (!abort.signal.aborted) await refreshed();
    } catch (error) {
      if (!isAbortError(error)) setRefreshError(errorMessage(error));
    } finally {
      if (!abort.signal.aborted) {
        setBusy(false);
        onBusy(false);
      }
    }
  }

  const done = queue.filter(item => item.state === "uploaded").length;
  const failures = queue.filter(item => item.state === "failed");
  const showInputs = expanded ?? (!reviewStarted || Boolean(book) || done < queue.length || Boolean(failure || refreshError));
  return <section className={styles.subpanel} aria-labelledby="admin-upload-heading">
    <div className={styles.sectionHeading}>
      <h3 id="admin-upload-heading">上传资料</h3>
      {reviewStarted ? <button type="button" className="button" aria-expanded={showInputs} aria-controls="admin-upload-controls"
        disabled={busy} onClick={() => setExpanded(!showInputs)}>{showInputs ? "收起上传" : "补充资料"}</button> : null}
    </div>
    {!showInputs ? <p>{workbook} · 已收到 {imageCount} 张图片</p> : null}
    <form id="admin-upload-controls" hidden={!showInputs} onSubmit={event => void send(event)} className={styles.uploadControls}>
      <div className={styles.uploadGrid}>
        <div className={styles.uploadForm}>
          {locked ? <strong>Excel 工作簿</strong> : <label className={styles.field}>Excel 工作簿
            <input ref={workbookInput} type="file" accept=".xlsx" disabled={disabled || busy}
              onChange={event => setBook(event.target.files?.[0])} />
          </label>}
          <small>{workbook ? "已上传 " + workbook : "支持 .xlsx，可预填工作表和列映射"}</small>
        </div>
        <div className={styles.uploadForm}>
          <label className={styles.field}>JPEG、PNG 图片或 ZIP
            <input ref={imagesInput} type="file" multiple accept="image/jpeg,image/png,.zip" disabled={disabled || busy}
              onChange={event => setQueue(Array.from(event.target.files ?? [], file => ({ file, state: "pending" })))} />
          </label>
          <small>已收到 {imageCount} 张图片</small>
        </div>
      </div>
      <div className={styles.actions}>
        <button className="button button-primary" disabled={disabled || busy || (!book && done === queue.length && !refreshError)}>
          {busy ? (book || done < queue.length ? "正在上传…" : "正在读取结果…")
            : refreshError && !book && done === queue.length ? "重试读取结果"
              : failures.length || failure ? "重试上传" : "上传所选资料"}
        </button>
        {queue.length > 0 ? <span role="status" className={styles.contextText}>
          {!busy && done === 0 && failures.length === 0 ? "已选 " + queue.length + " 个图片文件或压缩包"
            : "已上传 " + done + " / " + queue.length + " 个图片文件或压缩包" + (failures.length ? "，" + failures.length + " 个失败" : "")}
        </span> : null}
      </div>
    </form>
    {failure ? <p role="alert" className={styles.error}>{failure}</p> : null}
    {refreshError ? <p role="alert" className={styles.error}>读取任务结果失败。{refreshError}</p> : null}
    {failures.length ? <details open><summary>查看失败文件</summary>
      <ul>{failures.slice(0, 50).map((item, index) => <li key={index}>{item.file.name} · {item.message}</li>)}</ul>
      {failures.length > 50 ? <p>另有 {failures.length - 50} 个失败文件。</p> : null}
    </details> : null}
  </section>;
}
