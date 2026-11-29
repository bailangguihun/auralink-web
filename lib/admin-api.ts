import { apiRequest, ApiError, isAbortError, toApiError } from "./api.ts";
import { API_BASE_URL } from "./config.ts";

export type AdminAccount = {
  id: number; username: string; email: string; role: string; enabled: boolean; available: boolean;
};
export type AccountUpdate = { role: "ROLE_ADMIN" | "ROLE_USER" } | { enabled: boolean };
export type AdminAudit = {
  id: number; actor: string; action: string; target: string; detail: string; createdAt: string;
};
export type ImportSummary = {
  id: string; label: string; source: string; rights: string; workbookName: string | null;
  version: number; updatedAt: string; publishedRows: number;
};
export type Mapping = { sheet: string; headerStartRow?: number; headerRow: number; columns: Record<string, number> };
export type SheetRow = { number: number; cells: Record<number, string> };
export type SheetPreview = { name: string; rowCount: number; preview: SheetRow[] };
export type ReviewRow = {
  row: number; title: string; author: string; number: string; imageReference: string; imagePath: string | null;
  candidates: string[]; state: "READY" | "NEEDS_REVIEW" | "PUBLISHED" | "WITHDRAWN"; issues: string[];
  paintingId: string | null;
};
export type Receipt = { requestId: string; batchId: string; rows: number[]; createdAt: string };
export type ImportReview = {
  summary: ImportSummary; mapping: Mapping | null; suggestion: Mapping | null; images: string[];
  sheets: SheetPreview[]; fields: { key: string; label: string; aliases: string[] }[];
  rows: ReviewRow[]; receipts: Receipt[];
};
export type PublishIntent = { requestId: string; rows: number[]; version: number };

type Options = RequestInit;
const prefix = "/api/v1/admin";

export function adminClient(token: string, accessLost: (error: ApiError) => void) {
  function handle(error: unknown): never {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) accessLost(error);
    throw error;
  }

  async function request<T>(path: string, init: Options = {}): Promise<T> {
    try {
      return await apiRequest<T>(prefix + path, { ...init, token, cache: "no-store" });
    } catch (error) {
      return handle(error);
    }
  }

  async function transfer(path: string, init: Options, bodyType: "json" | "blob") {
    const headers = new Headers(init.headers);
    headers.set("Authorization", "Bearer " + token);
    headers.set("Accept", bodyType === "blob" ? "image/jpeg,image/png,application/json" : "application/json");
    let response: Response;
    try {
      response = await fetch(API_BASE_URL + prefix + path, { ...init, headers, cache: "no-store" });
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw new ApiError("连接中断，可以安全重试此操作。", 0, "network");
    }
    if (!response.ok) return handle(toApiError(response.status, await response.json().catch(() => null)));
    return bodyType === "blob" ? response.blob() : response.json();
  }

  const json = (method: string, value: unknown): Options => ({ method, body: JSON.stringify(value) });
  const upload = (method: string, file: File, signal: AbortSignal): Options => ({
    method, body: file, signal, headers: { "Content-Type": "application/octet-stream" },
  });
  const base = (id: string) => "/imports/" + encodeURIComponent(id);
  return {
    session: (signal: AbortSignal) => request<AdminAccount>("/session", { signal }),
    accounts: (query: string, page: number, signal: AbortSignal) =>
      request<{ items: AdminAccount[]; hasNext: boolean }>(
        "/accounts?" + new URLSearchParams({ q: query, page: String(page) }), { signal }),
    updateAccount: (id: number, value: AccountUpdate) =>
      request<AdminAccount>("/accounts/" + id, json("PATCH", value)),
    audit: (before: number | undefined, signal: AbortSignal) =>
      request<AdminAudit[]>(before ? "/audit?before=" + before : "/audit", { signal }),
    list: (page: number, signal: AbortSignal) => request<ImportSummary[]>("/imports?page=" + page, { signal }),
    review: (id: string, signal?: AbortSignal) => request<ImportReview>(base(id), { signal }),
    create: (value: Pick<ImportSummary, "id" | "label" | "source" | "rights">) =>
      request<ImportSummary>("/imports", json("POST", value)),
    uploadWorkbook: (id: string, file: File, signal: AbortSignal) =>
      transfer(base(id) + "/workbook?" + new URLSearchParams({ name: file.name }), upload("PUT", file, signal), "json"),
    uploadImage: (id: string, file: File, signal: AbortSignal) =>
      transfer(base(id) + "/images?" + new URLSearchParams({ path: file.webkitRelativePath || file.name }),
        upload("POST", file, signal), "json"),
    image: (id: string, path: string, signal: AbortSignal) =>
      transfer(base(id) + "/image?" + new URLSearchParams({ path }), { signal }, "blob") as Promise<Blob>,
    mapping: (id: string, mapping: Mapping, remember: boolean, version: number) =>
      request<ImportSummary>(base(id) + "/mapping", json("PUT", { mapping, remember, version })),
    choose: (id: string, row: number, path: string | null, version: number) =>
      request<ImportSummary>(base(id) + "/rows/" + row + "/image", json("PUT", { path, version })),
    publish: (id: string, value: PublishIntent) =>
      request<Receipt>(base(id) + "/publications", json("POST", value)),
    withdraw: (id: string, painting: string) =>
      request<{ state: "WITHDRAWN" }>(base(id) + "/paintings/" + encodeURIComponent(painting) + "/withdraw", { method: "POST" }),
  };
}

export type AdminClient = ReturnType<typeof adminClient>;
