'use strict';

const VAR_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;

/**
 * テンプレートの書式：1行目が `subject: 件名`、空行のあとが本文。
 */
function parseTemplate(text) {
  const normalized = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const m = /^subject:\s*(.*)$/i.exec(lines[0] ?? '');
  if (!m) throw new Error('テンプレートの1行目は `subject: 件名` にしてください');
  const subject = m[1].trim();
  if (!subject) throw new Error('件名が空です');
  if ((lines[1] ?? '').trim() !== '') throw new Error('テンプレートの2行目は空行にしてください');
  const body = lines.slice(2).join('\n').replace(/\n+$/, '') + '\n';
  return { subject, body };
}

function variablesIn(text) {
  return [...text.matchAll(VAR_RE)].map((m) => m[1]);
}

/** テンプレートで使われている変数のうち、CSVの見出しにないものを返す */
function unknownVariables(template, headers) {
  const used = new Set([...variablesIn(template.subject), ...variablesIn(template.body)]);
  return [...used].filter((v) => !headers.includes(v));
}

function fill(text, values) {
  return text.replace(VAR_RE, (_, name) => {
    if (!(name in values)) throw new Error(`変数 {{${name}}} はCSVの見出しにありません`);
    return values[name];
  });
}

function render(template, values) {
  // 件名は1行にする（差し込んだ値に改行があっても崩れないように）
  const subject = fill(template.subject, values).replace(/\s*\n\s*/g, ' ');
  return { subject, body: fill(template.body, values) };
}

module.exports = { parseTemplate, render, unknownVariables, variablesIn };
