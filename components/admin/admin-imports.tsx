"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { type AdminClient, type ImportSummary } from "@/lib/admin-api";
import { errorMessage, isAbortError } from "@/lib/api";
import { AdminImportReview } from "./admin-import-review";
import styles from "./admin.module.css";

const importIdPattern = /^[a-f0-9-]{36}$/i;

export function AdminImports({ client, operator }: { client: AdminClient; operator: number }) {
  const [current, setCurrent] = useState("");
  useEffect(() => {
    const remembered = new URLSearchParams(window.location.search).get("import");
    if (remembered && importIdPattern.test(remembered)) setCurrent(remembered);
  }, []);

  function open(id: string) {
    const params = new URLSearchParams({ section: "imports" });
    if (id) params.set("import", id);
    window.history.replaceState(null, "", "/admin?" + params);
    window.scrollTo(0, 0);
    setCurrent(id);
  }

  return current ? <AdminImportReview key={current} client={client} id={current} operator={operator} close={() => open("")} />
    : <ImportList client={client} open={open} />;
}

function ImportList({ client, open }: { client: AdminClient; open: (id: string) => void }) {
  const [imports, setImports] = useState<ImportSummary[] | null>(null);
  const [page, setPage] = useState(0);
  const [showCreate, setShowCreate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const createIntent = useRef<{ key: string; id: string } | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    void client.list(page, abort.signal).then(setImports).catch(error => {
      if (!isAbortError(error)) setError(errorMessage(error));
    });
    return () => abort.abort();
  }, [client, page]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const payload = { label: String(data.get("label")).trim(), source: String(data.get("source")).trim(),
      rights: String(data.get("rights")).trim() };
    const key = JSON.stringify(payload);
    if (createIntent.current?.key !== key) createIntent.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    setError("");
    try {
      const created = await client.create({ id: createIntent.current.id, ...payload });
      open(created.id);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby="admin-imports-heading">
      <div className={styles.sectionHeading}>
        <h2 id="admin-imports-heading">国画导入</h2>
        <button className="button button-primary" type="button" aria-expanded={showCreate}
          disabled={busy} onClick={() => setShowCreate(value => !value)}>{showCreate ? "取消新建" : "新建导入"}</button>
      </div>
      {showCreate ? <form className={styles.form} onSubmit={event => void create(event)}>
        <label className={styles.field}>批次名称<input name="label" required maxLength={150} placeholder="例如 某馆花鸟作品第一批" /></label>
        <label className={styles.field}>资料来源<input name="source" required maxLength={150} placeholder="同一资料来源的各批次使用相同名称" /></label>
        <label className={styles.field}>图片授权说明<input name="rights" required maxLength={500} placeholder="例如 公版，来源为馆藏开放目录" /></label>
        <div className={styles.actions}><button className="button button-primary" disabled={busy}>创建导入任务</button></div>
      </form> : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {!imports && !error ? <p role="status">正在读取导入任务…</p> : null}
      {imports?.length === 0 ? <p>暂无导入任务。</p> : null}
      {imports && imports.length > 0 ? <div className={styles.importList} role="region" aria-label="导入任务列表">
        <table role="table">
          <thead role="rowgroup"><tr role="row"><th scope="col">批次与来源</th><th scope="col">进度</th><th scope="col">操作</th></tr></thead>
          <tbody role="rowgroup">{imports.map(item => <tr key={item.id} role="row">
            <th scope="row" role="rowheader">{item.label}<small>{item.source}</small></th>
            <td role="cell">
              <span className={styles.badge} data-tone={item.publishedRows ? "active" : undefined}>
                {item.publishedRows ? "已发布 " + item.publishedRows + " 幅" : item.workbookName ? "已上传 Excel" : "待上传 Excel"}
              </span>
              <small><time dateTime={item.updatedAt}>{new Date(item.updatedAt).toLocaleString("zh-CN")}</time></small>
            </td>
            <td role="cell"><button className="button" onClick={() => open(item.id)}>打开</button></td>
          </tr>)}</tbody>
        </table>
      </div> : null}
      {page > 0 || imports?.length === 25 ? <div className={styles.pagination}>
        <button className="button" disabled={page === 0} onClick={() => { setImports(null); setPage(page - 1); }}>上一页</button>
        <span>第 {page + 1} 页</span>
        <button className="button" disabled={imports?.length !== 25} onClick={() => { setImports(null); setPage(page + 1); }}>下一页</button>
      </div> : null}
    </section>
  );
}
