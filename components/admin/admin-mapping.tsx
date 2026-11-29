"use client";

import { type FormEvent, useState } from "react";
import { type ImportReview, type Mapping } from "@/lib/admin-api";
import styles from "./admin.module.css";

function letters(position: number): string {
  let result = "";
  for (let index = position + 1; index > 0; index = Math.floor((index - 1) / 26)) {
    result = String.fromCharCode(65 + ((index - 1) % 26)) + result;
  }
  return result;
}

function headerRange(mapping: Mapping) {
  const first = mapping.headerStartRow ?? mapping.headerRow;
  return first < mapping.headerRow ? first + "–" + mapping.headerRow : String(mapping.headerRow);
}

export function AdminMapping({ review, busy, save }: {
  review: ImportReview; busy: boolean; save: (mapping: Mapping, remember: boolean) => Promise<boolean>;
}) {
  const [mapping, setMapping] = useState<Mapping>(
    review.mapping ?? review.suggestion ?? { sheet: review.sheets[0].name, headerRow: 1, columns: {} });
  const [remember, setRemember] = useState(true);
  const [expanded, setExpanded] = useState(!review.mapping && !review.suggestion);
  const sheet = review.sheets.find(item => item.name === mapping.sheet);
  const first = mapping.headerStartRow ?? mapping.headerRow;
  const headerRows = sheet?.preview.filter(row => row.number >= first && row.number <= mapping.headerRow) ?? [];
  const completePreview = headerRows.some(row => row.number === mapping.headerRow);
  const positions = completePreview
    ? [...new Set(headerRows.flatMap(row => Object.keys(row.cells).map(Number)))].sort((left, right) => left - right)
    : Array.from({ length: 128 }, (_, column) => column);
  const headerName = (column: number) => [...new Set(headerRows.map(row => row.cells[column]).filter(Boolean))]
    .slice(-2).map(label => label.slice(0, 48)).join(" / ");
  const locked = review.summary.publishedRows > 0;
  const suggestion = !review.mapping ? review.suggestion : null;
  const suggestedColumns = suggestion
    ? review.fields.filter(field => ["title", "image", "number"].includes(field.key)
      && suggestion.columns[field.key] !== undefined)
      .map(field => field.label + " " + letters(suggestion.columns[field.key]) + " 列")
    : [];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await save(mapping, remember)) setExpanded(false);
  }

  return <section className={styles.subpanel} aria-labelledby="admin-mapping-heading">
    <div className={styles.sectionHeading}>
      <h3 id="admin-mapping-heading">工作表与列映射</h3>
      <button className="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
        {expanded ? "收起映射" : locked ? "查看映射" : "调整映射"}
      </button>
    </div>
    {review.mapping ? <p>已选「{review.mapping.sheet}」第 {headerRange(review.mapping)} 行作为表头。</p> : null}
    {suggestion ? <p><strong>已为你预填</strong> · 「{suggestion.sheet}」第 {headerRange(suggestion)} 行作为表头
      {suggestedColumns.length ? "，" + suggestedColumns.join("、") : ""}。</p> : null}
    {!expanded && !review.mapping && suggestion ? <div className={styles.actions}>
      <button className="button button-primary" disabled={busy}
        onClick={() => void save(suggestion, remember)}>采用预填并核对</button>
      <label><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} /> 保存为同来源模板</label>
    </div> : null}
    {expanded ? <form className={styles.form} onSubmit={event => void submit(event)}>
      <fieldset className={styles.mappingFields} disabled={locked || busy}>
        <legend>工作表位置</legend>
        <label className={styles.field}>工作表<select value={mapping.sheet} onChange={event => {
          const selected = review.sheets.find(item => item.name === event.target.value);
          if (selected) setMapping(review.suggestion?.sheet === selected.name ? review.suggestion
            : { sheet: selected.name, headerRow: selected.preview[0]?.number ?? 1, columns: {} });
        }}>{review.sheets.map(item => <option key={item.name}>{item.name}</option>)}</select></label>
        <label className={styles.field}>表头起始行<input type="number" min={1} max={mapping.headerRow} required value={first}
          onChange={event => setMapping({ ...mapping, headerStartRow: Number(event.target.value), columns: {} })} /></label>
        <label className={styles.field}>表头结束行<input type="number" min={first} max={Math.min(first + 7, 5001)} required value={mapping.headerRow}
          onChange={event => setMapping({ ...mapping, headerStartRow: first, headerRow: Number(event.target.value), columns: {} })} /></label>
      </fieldset>
      <fieldset className={styles.mappingFields} disabled={locked || busy}>
        <legend>字段对应列</legend>
        {review.fields.map(field => <label className={styles.field} key={field.key}>{field.label}
          <select value={mapping.columns[field.key] ?? ""} onChange={event => {
            const columns = { ...mapping.columns };
            if (event.target.value === "") delete columns[field.key];
            else columns[field.key] = Number(event.target.value);
            setMapping({ ...mapping, columns });
          }}>
            <option value="">未选择</option>
            {positions.map(column => <option key={column} value={column}>
              {letters(column)} 列{headerName(column) ? " · " + headerName(column) : ""}
            </option>)}
          </select>
        </label>)}
      </fieldset>
      {locked ? null : <div className={styles.actions}>
        <label><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} /> 保存为同来源模板</label>
        <button className="button button-primary" disabled={busy}>保存映射并核对</button>
      </div>}
    </form> : null}
  </section>;
}
