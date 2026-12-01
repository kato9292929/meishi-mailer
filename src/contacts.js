'use strict';

const { parse } = require('csv-parse/sync');

const REQUIRED_HEADERS = ['氏名', '会社・団体', '部署・役職', 'メール', '電話', '住所', 'Web・SNS', 'メモ'];

// 名刺一覧では空欄が「—」などで入っているので、空として扱う値
const EMPTY_MARKERS = new Set(['', '—', '-', '－', 'ー', '―']);

function isEmptyValue(v) {
  return EMPTY_MARKERS.has(String(v ?? '').trim());
}

/**
 * CSVの文字列を読み、行ごとのオブジェクト（見出し名 → 値）の配列を返す。
 * rowNumber は見出しを1行目としたときのCSV上の行番号。
 */
function parseContacts(text) {
  const records = parse(text, {
    bom: true,
    columns: (header) => header.map((h) => String(h).trim()),
    skip_empty_lines: true,
    relax_column_count: true,
    trim: false,
  });
  const headers = records.length > 0 ? Object.keys(records[0]) : readHeaders(text);
  const missing = REQUIRED_HEADERS.filter((h) => !headers.includes(h));
  if (missing.length > 0) {
    throw new Error(`contacts.csv に必要な見出しがありません: ${missing.join(', ')}`);
  }
  return records.map((rec, i) => {
    const row = {};
    for (const h of headers) row[h] = String(rec[h] ?? '').trim();
    return { rowNumber: i + 2, values: row };
  });
}

function readHeaders(text) {
  const rows = parse(text, { bom: true, to_line: 1 });
  return rows.length > 0 ? rows[0].map((h) => String(h).trim()) : [];
}

module.exports = { parseContacts, isEmptyValue, REQUIRED_HEADERS };
