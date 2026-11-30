"use client";

import { type FormEvent, useEffect, useState } from "react";
import { type AccountUpdate, type AdminAccount, type AdminClient } from "@/lib/admin-api";
import { errorMessage, isAbortError } from "@/lib/api";
import { AdminDialog } from "./admin-dialog";
import styles from "./admin.module.css";

type Confirm = { account: AdminAccount; update: AccountUpdate; label: string };

export function AdminAccounts({ client, operator, onChangeSelf }: {
  client: AdminClient; operator: AdminAccount; onChangeSelf: () => void;
}) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [listing, setListing] = useState<{ items: AdminAccount[]; hasNext: boolean } | null>(null);
  const [reload, setReload] = useState(0);
  const [confirmError, setConfirmError] = useState("");
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void client.accounts(query, page, controller.signal).then(setListing).catch(error => {
      if (!isAbortError(error)) setError(errorMessage(error));
    });
    return () => controller.abort();
  }, [client, query, page, reload]);

  function submit(event: FormEvent) {
    event.preventDefault();
    lookup(search.trim());
  }

  function lookup(chosen: string) {
    setError("");
    setMessage("");
    setListing(null);
    setQuery(chosen);
    setPage(0);
    setReload(value => value + 1);
  }

  function ask(action: Confirm) {
    setConfirmError("");
    setConfirm(action);
  }

  async function apply() {
    if (!confirm) return;
    setBusy(true);
    setConfirmError("");
    setMessage("");
    try {
      const updated = await client.updateAccount(confirm.account.id, confirm.update);
      setListing(value => value ? { ...value, items: value.items.map(row => row.id === updated.id ? updated : row) } : value);
      setMessage(updated.username + "的「" + confirm.label + "」已生效。");
      setConfirm(null);
      if (updated.id === operator.id) onChangeSelf();
    } catch (error) {
      setConfirmError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function changePage(next: number) {
    setConfirm(null);
    setListing(null);
    setError("");
    setPage(next);
  }

  return (
    <section className={styles.panel} aria-labelledby="admin-accounts-heading">
      <div className={styles.sectionHeading}>
        <h2 id="admin-accounts-heading">账号管理</h2>
        {listing ? <span className={styles.contextText}>{query ? "搜索「" + query + "」 · " : ""}本页 {listing.items.length} 个账号</span> : null}
      </div>
      <form className={styles.searchBar} onSubmit={submit}>
        <input type="search" aria-label="用户名或邮箱" placeholder="搜索用户名或邮箱" value={search} maxLength={100}
          onChange={event => setSearch(event.target.value)} />
        <button className="button button-primary" disabled={busy}>搜索</button>
        {query || search ? <button className="button button-quiet" type="button" disabled={busy}
          onClick={() => { setSearch(""); if (query || error) lookup(""); }}>清除</button> : null}
      </form>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {message ? <p className={styles.success} role="status">{message}</p> : null}
      {confirm ? <AdminDialog title={"确认" + confirm.label} busy={busy} close={() => setConfirm(null)}>
        <p><strong>{confirm.account.username}</strong><small>{confirm.account.email}</small></p>
        <p>{"enabled" in confirm.update
          ? confirm.update.enabled ? "允许该账号重新登录。" : "该账号将无法继续使用登录功能。"
          : confirm.update.role === "ROLE_ADMIN" ? "该账号将拥有管理员控制台的全部权限。" : "该账号将失去管理员控制台的访问权限。"}</p>
        {confirm.account.id === operator.id ? <p className={styles.warning}>此操作会影响你当前使用的账号。</p> : null}
        {confirmError ? <p className={styles.error} role="alert">{confirmError}</p> : null}
        <div className={styles.dialogActions}>
          <form method="dialog"><button className="button" autoFocus disabled={busy}>取消</button></form>
          <button type="button" className={"button " + (confirm.label === "禁止登录" || confirm.label === "撤销管理员"
            ? "button-clear" : "button-primary")} disabled={busy} onClick={() => void apply()}>
            {busy ? "正在处理…" : "确认" + confirm.label}
          </button>
        </div>
      </AdminDialog> : null}
      {!listing && !error ? <p role="status">正在加载账号…</p> : null}
      {listing?.items.length === 0 ? <p className={styles.empty}>没有匹配的账号。</p> : null}
      {listing && listing.items.length > 0 ? <div className={styles.accountList} role="region" aria-label="账号列表">
        <table role="table">
          <thead role="rowgroup"><tr role="row"><th scope="col">账号</th><th scope="col">角色与状态</th><th scope="col">操作</th></tr></thead>
          <tbody role="rowgroup">{listing.items.map(account => {
            const admin = account.role === "ROLE_ADMIN";
            return <tr key={account.id} role="row">
              <th scope="row" role="rowheader">
                {account.username}{account.id === operator.id ? <span className={styles.currentAccount}>当前账号</span> : null}
                {account.email ? <small>{account.email}</small> : null}
              </th>
              <td role="cell"><div className={styles.badges}>
                <span className={styles.badge} data-tone={admin ? "admin" : undefined}>{admin ? "管理员" : "普通账号"}</span>
                <span className={styles.badge} data-tone={account.enabled && account.available ? "active" : "restricted"}>
                  {account.enabled ? (account.available ? "可登录" : "账号受限") : "已禁止"}
                </span>
              </div></td>
              <td role="cell"><div className={styles.actions}>
                <button type="button" className="button" disabled={busy} onClick={() => ask({
                  account, update: { role: admin ? "ROLE_USER" : "ROLE_ADMIN" },
                  label: admin ? "撤销管理员" : "授予管理员",
                })}>{admin ? "撤销管理员" : "授予管理员"}</button>
                <button type="button" className={account.enabled ? "button button-clear" : "button"} disabled={busy} onClick={() => ask({
                  account, update: { enabled: !account.enabled }, label: account.enabled ? "禁止登录" : "恢复登录",
                })}>{account.enabled ? "禁止登录" : "恢复登录"}</button>
              </div></td>
            </tr>;
          })}</tbody>
        </table>
      </div> : null}
      {page > 0 || listing?.hasNext ? <div className={styles.pagination}>
        <button type="button" className="button" disabled={page === 0 || busy} onClick={() => changePage(page - 1)}>上一页</button>
        <span>第 {page + 1} 页</span>
        <button type="button" className="button" disabled={!listing?.hasNext || busy} onClick={() => changePage(page + 1)}>下一页</button>
      </div> : null}
    </section>
  );
}
