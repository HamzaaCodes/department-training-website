/**
 * CSV generation (RFC 4180) with spreadsheet formula-injection protection:
 * cells beginning with = + - @ tab or CR are prefixed with an apostrophe.
 */
export function csvCell(value) {
  if (value === null || value === undefined) return "";
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(columns, rows) {
  const header = columns.map((c) => csvCell(c.label)).join(",");
  const lines = rows.map((row) => columns.map((c) => csvCell(typeof c.value === "function" ? c.value(row) : row[c.key])).join(","));
  // BOM so Excel opens UTF-8 names correctly.
  return `﻿${[header, ...lines].join("\r\n")}\r\n`;
}
