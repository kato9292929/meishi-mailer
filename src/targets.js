'use strict';

const { isEmptyValue } = require('./contacts');

// 1つのアドレスとして送れる形かを見る。日本語や「…」などASCII以外の文字は不正とする。
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

function checkEmail(raw) {
  const value = String(raw ?? '').trim();
  if (isEmptyValue(value)) return { ok: false, reason: 'メール欄が空' };
  if (!EMAIL_RE.test(value) || value.includes('..')) {
    return { ok: false, reason: `メールの形式が不正（${value}）` };
  }
  return { ok: true, email: value };
}

/**
 * 連絡先を「送る対象」と「送らない対象（理由つき）」に分ける。
 * - メール欄が空・形式が不正
 * - 同じアドレスの重複（先に出てきた行だけを送る）
 * - sent.jsonl で同じテンプレートを送信済みのアドレス
 */
function classify(contacts, { templateName, sentEntries = [] }) {
  const alreadySent = new Set(
    sentEntries.filter((e) => e.template === templateName).map((e) => String(e.to).toLowerCase()),
  );
  const seen = new Map(); // 小文字のアドレス → 最初の行番号
  const targets = [];
  const skipped = [];
  for (const c of contacts) {
    const name = c.values['氏名'] || '(氏名なし)';
    const check = checkEmail(c.values['メール']);
    if (!check.ok) {
      skipped.push({ contact: c, name, reason: check.reason });
      continue;
    }
    const key = check.email.toLowerCase();
    if (seen.has(key)) {
      skipped.push({ contact: c, name, email: check.email, reason: `同じアドレスの重複（${seen.get(key)}行目と同じ）` });
      continue;
    }
    seen.set(key, c.rowNumber);
    if (alreadySent.has(key)) {
      skipped.push({ contact: c, name, email: check.email, reason: `テンプレート「${templateName}」で送信済み` });
      continue;
    }
    targets.push({ contact: c, name, email: check.email });
  }
  return { targets, skipped };
}

module.exports = { classify, checkEmail };
