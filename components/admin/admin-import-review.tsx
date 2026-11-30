"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { type AdminClient, type ImportReview, type PublishIntent, type ReviewRow } from "@/lib/admin-api";
import { reconcileSelection, selectableRows } from "@/lib/admin-selection";
import { ApiError, errorMessage, isAbortError } from "@/lib/api";
import { AdminDialog } from "./admin-dialog";
import { AdminMapping } from "./admin-mapping";
import { AdminUpload } from "./admin-upload";
import styles from "./admin.module.css";

type RowState = ReviewRow["state"];
const statusLabel: Record<RowState, string> = {
  READY: "可发布", NEEDS_REVIEW: "待处理", PUBLISHED: "已发布", WITHDRAWN: "已下架",
};
const pageSize = 25;
const publishLimit = 500;

function readIntent(key: string): PublishIntent | null {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
    if (value && typeof value.requestId === "string" && Number.isSafeInteger(value.version)
        && Array.isArray(value.rows) && value.rows.length > 0 && value.rows.length <= publishLimit
        && value.rows.every((row: unknown) => Number.isSafeInteger(row))) {
      return value as PublishIntent;
    }
  } catch {
    return null;
  }
  return null;
}

function writeIntent(key: string, value: PublishIntent | null) {
  try {
    if (value) window.sessionStorage.setItem(key, JSON.stringify(value));
    else window.sessionStorage.removeItem(key);
  } catch {
    // The server keeps the durable receipt even when browser storage is unavailable.
  }
}

export function AdminImportReview({ client, id, operator, close }: {
  client: AdminClient; id: string; operator: number; close: () => void;
}) {
  const [review, setReview] = useState<ImportReview | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [filter, setFilter] = useState<RowState | "ALL" | null>(null);
  const [search, setSearch] = useState("");
  const [goToReview, setGoToReview] = useState(0);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const [page, setPage] = useState(0);
  const [inspected, setInspected] = useState<number>();
  const [removal, setRemoval] = useState<ReviewRow>();
  const [intent, setIntent] = useState<PublishIntent | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [notice, setNotice] = useState("");
  const retryKey = "artlive.admin.publish.v1." + operator + "." + id;

  const refreshed = useCallback(async (signal?: AbortSignal) => {
    const result = await client.review(id, signal);
    setReview(result);
    setSelected(value => reconcileSelection(value, result.rows));
    const saved = readIntent(retryKey);
    if (saved && result.receipts.some(receipt => receipt.requestId === saved.requestId)) {
      writeIntent(retryKey, null);
      setIntent(null);
      setUncertain(false);
      setNotice("已确认上次发布结果，可在发布回执中查看。");
    }
  }, [client, id, retryKey]);

  useEffect(() => {
    const controller = new AbortController();
    const saved = readIntent(retryKey);
    if (saved) { setIntent(saved); setUncertain(true); }
    void refreshed(controller.signal).catch(error => {
      if (!isAbortError(error)) setError(errorMessage(error));
    });
    return () => controller.abort();
  }, [refreshed, retryKey]);

  useEffect(() => {
    if (!goToReview) return;
    const heading = reviewHeading.current;
    heading?.scrollIntoView({ block: "start" });
    heading?.focus({ preventScroll: true });
  }, [goToReview]);

  async function mutate(action: () => Promise<unknown>, success: string, insideDialog = false) {
    setBusy(true);
    setError("");
    setDialogError("");
    setNotice("");
    try {
      await action();
      await refreshed();
      setNotice(success);
      return true;
    } catch (error) {
      if (insideDialog) setDialogError(errorMessage(error));
      else setError(errorMessage(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function publish(payload: PublishIntent) {
    writeIntent(retryKey, payload);
    setBusy(true);
    setError("");
    setDialogError("");
    setNotice("");
    try {
      const receipt = await client.publish(id, payload);
      writeIntent(retryKey, null);
      setIntent(null);
      setUncertain(false);
      setNotice("已发布 " + receipt.rows.length + " 幅画作。");
      setSelected([]);
      setFilter(null);
      setPage(0);
      await refreshed();
    } catch (error) {
      if (error instanceof ApiError && error.status > 0 && error.status < 500 && error.status !== 429) {
        writeIntent(retryKey, null);
        setIntent(null);
        setUncertain(false);
        await refreshed().catch(() => undefined);
      } else {
        setUncertain(true);
      }
      setError(errorMessage(error, "尚未确认发布结果，请用原提交编号重试。"));
    } finally {
      setBusy(false);
    }
  }

  if (!review) return <section className={styles.panel} aria-label="导入任务">
    <button className="button" onClick={close}>返回导入任务</button>
    {error ? <p className={styles.error} role="alert">{error}</p> : <p role="status">正在加载导入任务…</p>}
  </section>;

  const summary = review.summary;
  const counts = { READY: 0, NEEDS_REVIEW: 0, PUBLISHED: 0, WITHDRAWN: 0 };
  for (const row of review.rows) counts[row.state]++;
  const activeFilter = filter ?? (counts.READY ? "READY" : counts.NEEDS_REVIEW ? "NEEDS_REVIEW" : counts.PUBLISHED ? "PUBLISHED" : "ALL");
  const query = search.trim().toLowerCase();
  const visible = review.rows.filter(row => (activeFilter === "ALL" || row.state === activeFilter)
    && (!query || [row.title, row.author, row.number, row.imageReference, row.imagePath, String(row.row)]
      .some(value => value?.toLowerCase().includes(query))));
  const bulkRows = selectableRows(visible);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(visible.length / pageSize) - 1));
  const shown = visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const activeRow = review.rows.find(row => row.row === inspected);
  const disabled = busy || uploading || Boolean(intent);
  const selection = new Set(selected);

  function toggleRow(row: number, checked: boolean) {
    setSelected(value => checked ? (value.length < publishLimit ? [...value, row] : value)
      : value.filter(number => number !== row));
  }

  function preparePublish() {
    if (!selected.length) return;
    setIntent({ rows: [...selected].sort((a, b) => a - b), version: summary.version, requestId: crypto.randomUUID() });
    setUncertain(false);
    setDialogError("");
  }

  return <section className={styles.panel} aria-labelledby="admin-import-heading">
    <div className={styles.sectionHeading}>
      <div><h2 id="admin-import-heading">{summary.label}</h2><p>{summary.source} · {summary.rights}</p></div>
      <div className={styles.actions}>
        {review.receipts.length ? <a className="button" href="#admin-receipts-heading">查看发布回执</a> : null}
        <button className="button" onClick={close} disabled={busy || uploading}>返回导入任务</button>
      </div>
    </div>
    <AdminUpload key={id} client={client} id={id} workbook={summary.workbookName} locked={summary.publishedRows > 0}
      imageCount={review.images.length} reviewStarted={Boolean(review.mapping)}
      disabled={busy || Boolean(intent)} refreshed={refreshed} onBusy={setUploading} />
    {review.sheets.length ? <AdminMapping key={summary.workbookName + "/" + JSON.stringify(review.suggestion)}
      review={review} busy={disabled} save={async (mapping, remember) => {
        const saved = await mutate(() => client.mapping(id, mapping, remember, summary.version), "列映射已保存。");
        if (saved) {
          setFilter(null);
          setSearch("");
          setPage(0);
          setGoToReview(value => value + 1);
        }
        return saved;
      }} /> : null}
    {error && !uncertain ? <p className={styles.error} role="alert">{error}</p> : null}
    {notice ? <p className={styles.success} role="status">{notice}</p> : null}
    {review.mapping ? <section className={styles.subpanel} aria-labelledby="admin-review-heading">
      <h3 id="admin-review-heading" ref={reviewHeading} tabIndex={-1}>核对与发布</h3>
      <div className={styles.reviewFilters} role="group" aria-label="按状态查看">
        <button className="button" aria-pressed={activeFilter === "ALL"} onClick={() => { setFilter("ALL"); setPage(0); }}>
          全部 <span>{review.rows.length}</span>
        </button>
        {Object.entries(statusLabel).map(([key, label]) => {
          const state = key as RowState;
          return <button key={key} className="button" aria-pressed={activeFilter === state}
            onClick={() => { setFilter(state); setPage(0); }}>{label} <span>{counts[state]}</span></button>;
        })}
      </div>
      <input type="search" aria-label="搜索作品或行号" placeholder="搜索画名、作者、图片名或行号" className={styles.reviewSearch}
        value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} />
      {intent && uncertain ? <div className={styles.confirm} aria-label="待确认的发布">
        <p>上次发布仍待确认，请使用原提交编号重试。</p>
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        <div className={styles.actions}>
          <button className="button button-primary" disabled={busy || uploading} onClick={() => void publish(intent)}>重试并读取发布结果</button>
          <button className="button" disabled={busy} onClick={() => void refreshed().catch(error => setError(errorMessage(error)))}>
            刷新回执
          </button>
        </div>
      </div> : null}
      {intent && !uncertain ? <AdminDialog title="确认发布画作" busy={busy} close={() => setIntent(null)}>
        <p>将所选 {intent.rows.length} 幅画作发布到画廊。其余作品会留在任务中。</p>
        <div className={styles.dialogActions}>
          <form method="dialog"><button className="button" autoFocus disabled={busy}>取消</button></form>
          <button className="button button-primary" disabled={busy || uploading} onClick={() => void publish(intent)}>
            {busy ? "正在发布…" : "确认发布"}
          </button>
        </div>
      </AdminDialog> : null}
      {removal ? <AdminDialog title="确认下架画作" busy={busy} close={() => setRemoval(undefined)}>
        <p>《{removal.title}》将从画廊下架。</p>
        {dialogError ? <p className={styles.error} role="alert">{dialogError}</p> : null}
        <div className={styles.dialogActions}>
          <form method="dialog"><button className="button" autoFocus disabled={busy}>取消</button></form>
          <button className="button button-clear" disabled={disabled} onClick={async () => {
            const paintingId = removal.paintingId;
            if (paintingId && await mutate(() => client.withdraw(id, paintingId), "画作已下架。", true)) {
              setRemoval(undefined);
            }
          }}>{busy ? "正在下架…" : "确认下架"}</button>
        </div>
      </AdminDialog> : null}
      {activeRow && activeRow.state !== "PUBLISHED" && activeRow.state !== "WITHDRAWN" ? <ImageCheck
        key={activeRow.row} client={client} id={id} images={review.images} row={activeRow} busy={busy}
        disabled={disabled} saveError={dialogError} close={() => setInspected(undefined)} choose={async path => {
          if (await mutate(() => client.choose(id, activeRow.row, path, summary.version), "图片匹配已保存。", true)) {
            setInspected(undefined);
          }
        }} /> : null}
      <div className={styles.reviewTable} role="region" aria-label="画作核对列表">
        <table role="table">
          <thead role="rowgroup"><tr role="row"><th scope="col">选择</th><th scope="col">作品与图片</th>
            <th scope="col">状态</th><th scope="col">操作</th></tr></thead>
          <tbody role="rowgroup">{shown.map(row => <tr key={row.row} role="row">
            <td role="cell"><input type="checkbox" aria-label={"选择第 " + row.row + " 行"} checked={selection.has(row.row)}
              disabled={disabled || row.state !== "READY" || (!selection.has(row.row) && selected.length >= publishLimit)}
              onChange={event => toggleRow(row.row, event.target.checked)} /></td>
            <th scope="row" role="rowheader">
              <strong>{row.title || "未填画名"}</strong>
              <small>{["第 " + row.row + " 行", row.author, row.number].filter(Boolean).join(" · ")}</small>
              <small>{row.imagePath ?? (row.imageReference || "未填写图片名")}</small>
            </th>
            <td role="cell"><span className={styles.badge} data-tone={row.state === "NEEDS_REVIEW" ? "restricted" : row.state === "READY" ? "active" : undefined}>
              {statusLabel[row.state]}</span>{row.issues.map(issue => <small key={issue}>{issue}</small>)}</td>
            <td role="cell"><div className={styles.actions}>
              {row.state === "PUBLISHED" && row.paintingId ? <>
                <Link className="button" href={"/gallery/" + row.paintingId} prefetch={false}>画廊详情</Link>
                <button className="button button-clear" disabled={disabled} onClick={() => { setDialogError(""); setRemoval(row); }}>下架</button>
              </> : row.state !== "WITHDRAWN" ? <button className="button" disabled={disabled}
                onClick={() => { setDialogError(""); setInspected(row.row); }}>核对图片</button> : null}
            </div></td>
          </tr>)}</tbody>
        </table>
        {shown.length === 0 ? <p>当前筛选下没有作品。</p> : null}
      </div>
      {visible.length > pageSize ? <div className={styles.pagination}>
        <button className="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>上一页</button>
        <span>第 {currentPage + 1} / {Math.ceil(visible.length / pageSize)} 页</span>
        <button className="button" disabled={(currentPage + 1) * pageSize >= visible.length} onClick={() => setPage(currentPage + 1)}>下一页</button>
      </div> : null}
      {bulkRows.length || selected.length ? <div className={styles.selectionBar}>
        <div className={styles.actions}>
          <button className="button" disabled={disabled || !bulkRows.length || selected.length >= publishLimit}
            onClick={() => setSelected(current => [...new Set([...current, ...bulkRows])].slice(0, publishLimit))}>
            {query ? "选择搜索结果中的可发布作品" : "选择可发布作品"}
          </button>
          {selected.length ? <button className="button button-quiet" disabled={disabled} onClick={() => setSelected([])}>清除选择</button> : null}
        </div>
        <button className="button button-primary" disabled={disabled || !selected.length} onClick={preparePublish}>
          {selected.length ? "发布所选 " + selected.length + " 幅" : "发布所选"}
        </button>
      </div> : null}
    </section> : null}
    {review.receipts.length ? <section className={styles.subpanel} aria-labelledby="admin-receipts-heading">
      <h3 id="admin-receipts-heading">发布回执</h3>
      <ul className={styles.receipts}>{review.receipts.map(receipt => <li key={receipt.requestId}>
        <strong>已提交 {receipt.rows.length} 幅</strong><time dateTime={receipt.createdAt}>{new Date(receipt.createdAt).toLocaleString("zh-CN")}</time>
        <small>{receipt.batchId}</small>
      </li>)}</ul>
    </section> : null}
  </section>;
}

function ImageCheck({ client, id, images, row, busy, disabled, saveError, close, choose }: {
  client: AdminClient; id: string; images: string[]; row: ReviewRow; busy: boolean; disabled: boolean; saveError: string;
  close: () => void; choose: (path: string | null) => Promise<void>;
}) {
  const list = useId();
  const [path, setPath] = useState(row.imagePath ?? "");
  const [blob, setBlob] = useState("");
  const [error, setError] = useState("");
  const exists = images.includes(path);
  const matches = images.filter(image => !path || image.toLowerCase().includes(path.toLowerCase())).slice(0, 80);

  useEffect(() => {
    setBlob("");
    setError("");
    if (!exists) return;
    const controller = new AbortController();
    let url = "";
    void client.image(id, path, controller.signal).then(image => {
      if (!controller.signal.aborted) {
        url = URL.createObjectURL(image);
        setBlob(url);
      }
    }).catch(error => { if (!isAbortError(error)) setError(errorMessage(error)); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [client, id, path, exists]);

  return <AdminDialog title={"第 " + row.row + " 行 · " + (row.title || "未填画名")} busy={busy} wide close={close}>
    <div className={styles.imageGrid}>
      <div>
        <label className={styles.field}>已上传的图片路径
          <input value={path} list={list} onChange={event => setPath(event.target.value)} />
          <datalist id={list}>{matches.map(path => <option key={path} value={path} />)}</datalist>
        </label>
        {row.candidates.length ? <div className={styles.actions}>{row.candidates.map(path =>
          <button type="button" className="button" key={path} disabled={disabled} onClick={() => setPath(path)}>{path}</button>)}</div> : null}
        <div className={styles.actions}>
          <button type="button" className="button button-primary" disabled={disabled || !exists} onClick={() => void choose(path)}>使用这张图片</button>
          <button type="button" className="button" disabled={disabled} onClick={() => void choose(null)}>恢复自动匹配</button>
        </div>
      </div>
      {blob ? <img className={styles.preview} src={blob} alt={row.title || "待核对的画作图片"} /> : null}
      {exists && !blob && !error ? <p role="status">正在读取图片…</p> : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
    </div>
    {saveError ? <p className={styles.error} role="alert">{saveError}</p> : null}
    <form method="dialog" className={styles.dialogActions}><button className="button" disabled={busy}>关闭核对</button></form>
  </AdminDialog>;
}
