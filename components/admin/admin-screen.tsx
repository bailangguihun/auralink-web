"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSession } from "@/components/session-provider";
import { adminClient, type AdminAccount } from "@/lib/admin-api";
import { type ApiError, errorMessage, isAbortError } from "@/lib/api";
import { AdminAccounts } from "./admin-accounts";
import { AdminAuditLog } from "./admin-audit-log";
import { AdminImports } from "./admin-imports";
import styles from "./admin.module.css";

const tabs = [
  { key: "accounts", label: "账号管理" },
  { key: "imports", label: "国画导入" },
  { key: "audit", label: "操作记录" },
] as const;
type Tab = typeof tabs[number]["key"];

export function AdminScreen() {
  const { token, sessionIdentity, signOut, signOutIfCurrent } = useSession();
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("accounts");
  const [account, setAccount] = useState<AdminAccount | null>(null);
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState(0);
  const accessLost = useCallback((error: ApiError) => {
    setAccount(null);
    if (error.status === 401) signOutIfCurrent(sessionIdentity);
    else setFailure("当前账号没有管理员权限。");
  }, [sessionIdentity, signOutIfCurrent]);
  const client = useMemo(() => token ? adminClient(token, accessLost) : null, [token, accessLost]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const section = params.get("section");
    if (section === "audit" || section === "accounts" || section === "imports") setTab(section);
    else if (params.has("import")) setTab("imports");
  }, []);

  useEffect(() => {
    if (!client) return;
    const controller = new AbortController();
    void client.session(controller.signal).then(setAccount).catch(error => {
      if (!isAbortError(error)) setFailure(errorMessage(error));
    });
    return () => controller.abort();
  }, [client, retry]);

  function selectTab(next: Tab) {
    const params = new URLSearchParams(window.location.search);
    params.set("section", next);
    window.history.replaceState(null, "", "/admin?" + params);
    window.scrollTo(0, 0);
    setTab(next);
  }

  return (
    <main className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <h1>管理员控制端</h1>
          {account && client ? <nav className={styles.tabs} aria-label="管理模块">
            {tabs.map(item => <button key={item.key} type="button" aria-current={tab === item.key ? "page" : undefined}
              onClick={() => selectTab(item.key)}>{item.label}</button>)}
          </nav> : null}
          <div className={styles.headerActions}>
            {account ? <span className={styles.operator} title={account.username}>{account.username}</span> : null}
            <Link href="/gallery" prefetch={false} className="button">返回画廊</Link>
            {account ? <button type="button" className="button button-quiet" onClick={() => {
              signOut();
              router.push("/");
            }}>退出</button> : null}
          </div>
        </div>
      </header>
      <div className={styles.workspace}>
        {failure ? <section className={styles.panel} aria-label="管理员访问状态">
          <p role="alert" className={styles.error}>{failure}</p>
          <button className="button" onClick={() => { setFailure(""); setRetry(value => value + 1); }}>重新检查</button>
        </section> : null}
        {!account && !failure ? <p role="status">正在确认管理员权限…</p> : null}
        {account && client ? <>
          {tab === "accounts" ? <AdminAccounts client={client} operator={account} onChangeSelf={() => {
            setAccount(null);
            setRetry(value => value + 1);
          }} /> : null}
          {tab === "imports" ? <AdminImports client={client} operator={account.id} /> : null}
          {tab === "audit" ? <AdminAuditLog client={client} /> : null}
        </> : null}
      </div>
    </main>
  );
}
