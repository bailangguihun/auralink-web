"use client";

import { useEffect, useState } from "react";
import { type AdminAudit, type AdminClient } from "@/lib/admin-api";
import { errorMessage, isAbortError } from "@/lib/api";
import styles from "./admin.module.css";

const names: Record<string, string> = {
  GRANT_ADMIN: "授予管理员", REVOKE_ADMIN: "撤销管理员", DISABLE_LOGIN: "禁止登录", ENABLE_LOGIN: "恢复登录",
  CREATE_IMPORT: "创建导入任务", PUBLISH_PAINTINGS: "发布国画", WITHDRAW_PAINTING: "下架国画",
};
function targetLabel(record: AdminAudit): string {
  try {
    const detail = JSON.parse(record.detail);
    if (typeof detail?.username === "string") return detail.username;
    if (typeof detail?.label === "string") return detail.label;
    if (typeof detail?.count === "number") return "发布 " + detail.count + " 幅";
  } catch {
    // Historical records may carry details as plain text.
  }
  return record.target;
}

export function AdminAuditLog({ client }: { client: AdminClient }) {
  const [records, setRecords] = useState<AdminAudit[]>([]);
  const [before, setBefore] = useState<number>();
  const [refresh, setRefresh] = useState(0);
  const [more, setMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void client.audit(before, controller.signal).then(items => {
      setRecords(value => before ? [...value, ...items] : items);
      setMore(items.length === 30);
      setLoaded(true);
    }).catch(error => { if (!isAbortError(error)) setMessage(errorMessage(error)); });
    return () => controller.abort();
  }, [client, before, refresh]);

  return (
    <section className={styles.panel} aria-labelledby="admin-audit-heading">
      <div className={styles.sectionHeading}>
        <h2 id="admin-audit-heading">操作记录</h2>
        <button type="button" className="button" onClick={() => {
          setBefore(undefined);
          setMore(false);
          setMessage("");
          setRefresh(value => value + 1);
        }}>刷新记录</button>
      </div>
      {message ? <p className={styles.error} role="alert">{message}</p> : null}
      {!loaded && !message ? <p role="status">正在读取操作记录…</p> : null}
      {loaded && records.length === 0 ? <p>暂无操作记录。</p> : null}
      {records.length > 0 ? <div className={styles.auditList} role="region" aria-label="操作记录列表">
        <table role="table">
          <thead role="rowgroup"><tr role="row"><th scope="col">操作</th><th scope="col">操作者与时间</th>
            <th scope="col">对象和结果</th></tr></thead>
          <tbody role="rowgroup">{records.map(record => {
            const target = targetLabel(record);
            return <tr key={record.id} role="row">
              <th scope="row" role="rowheader">{names[record.action] ?? record.action}</th>
              <td role="cell">{record.actor}<small><time dateTime={record.createdAt}>{new Date(record.createdAt).toLocaleString("zh-CN")}</time></small></td>
              <td role="cell"><details><summary>{target}</summary>
                {target !== record.target ? <small>{record.target}</small> : null}
                <pre>{record.detail}</pre>
              </details></td>
            </tr>;
          })}</tbody>
        </table>
      </div> : null}
      {more ? <div className={styles.pagination}>
        <button className="button" onClick={() => { setMore(false); setBefore(records.at(-1)?.id); }}>加载更早记录</button>
      </div> : null}
    </section>
  );
}
