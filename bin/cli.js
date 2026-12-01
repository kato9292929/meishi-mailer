#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');
const { parseArgs } = require('node:util');

const { parseContacts } = require('../src/contacts');
const { parseTemplate, render, unknownVariables } = require('../src/template');
const { classify, checkEmail } = require('../src/targets');
const { buildMessage, toRaw } = require('../src/mime');
const { readSentLog, appendSentLog } = require('../src/sentlog');
const gmail = require('../src/gmail');

const ROOT = path.resolve(__dirname, '..');
const P = {
  contacts: path.join(ROOT, 'contacts.csv'),
  config: path.join(ROOT, 'config.json'),
  credentials: path.join(ROOT, 'credentials.json'),
  token: path.join(ROOT, 'token.json'),
  sent: path.join(ROOT, 'sent.jsonl'),
  out: path.join(ROOT, 'out'),
  templates: path.join(ROOT, 'templates'),
};

function fail(msg) {
  console.error(`エラー: ${msg}`);
  process.exit(1);
}

function readFileOrFail(file, hint) {
  if (!fs.existsSync(file)) fail(`${path.relative(ROOT, file)} がありません。${hint}`);
  return fs.readFileSync(file, 'utf8');
}

function loadConfig() {
  const cfg = JSON.parse(readFileOrFail(P.config, 'config.example.json をコピーして作ってください。'));
  if (typeof cfg.fromName !== 'string' || cfg.fromName.trim() === '') fail('config.json の fromName（送信者の表示名）が空です');
  const from = checkEmail(cfg.fromAddress);
  if (!from.ok) fail('config.json の fromAddress に、OAuthでログインするGmailアカウントのアドレスを入れてください');
  const interval = Number(cfg.intervalSeconds);
  if (!Number.isFinite(interval) || interval < 0) fail('config.json の intervalSeconds は0以上の数にしてください');
  return { fromName: cfg.fromName.trim(), fromAddress: from.email, intervalSeconds: interval };
}

function loadTemplate(name) {
  if (!name) fail('--template <名前> を指定してください（templates/<名前>.md）');
  if (!/^[^/\\]+$/.test(name)) fail('--template にはファイル名だけを指定してください');
  return parseTemplate(readFileOrFail(path.join(P.templates, `${name}.md`), 'templates/ にテンプレートを置いてください。'));
}

/** preview と send で共通の準備：CSV・テンプレート・送信記録を読み、対象を分ける */
function prepare(templateName, onlyList) {
  const template = loadTemplate(templateName);
  const contacts = parseContacts(readFileOrFail(P.contacts, 'Sheetsから書き出したCSVを contacts.csv として置いてください。'));
  const headers = contacts.length > 0 ? Object.keys(contacts[0].values) : [];
  const unknown = unknownVariables(template, headers);
  if (unknown.length > 0) fail(`テンプレートの変数がCSVの見出しにありません: ${unknown.map((v) => `{{${v}}}`).join(', ')}`);

  const { targets, skipped } = classify(contacts, { templateName, sentEntries: readSentLog(P.sent) });
  if (onlyList.length === 0) return { template, targets, skipped, tests: [] };

  // --only：指定したアドレスだけに絞る。CSVにないアドレス（本人宛ての動作確認など）は、
  // 送る対象の先頭行の値で差し込んだテスト送信にする。
  const wanted = [];
  for (const raw of onlyList) {
    const check = checkEmail(raw);
    if (!check.ok) fail(`--only のアドレスが不正です: ${raw}`);
    wanted.push(check.email);
  }
  const wantedSet = new Set(wanted.map((e) => e.toLowerCase()));
  const narrowed = targets.filter((t) => wantedSet.has(t.email.toLowerCase()));
  const narrowedSkipped = skipped.filter((s) => s.email && wantedSet.has(s.email.toLowerCase()));
  const known = new Set([...narrowed, ...narrowedSkipped].map((t) => t.email.toLowerCase()));
  const tests = [];
  for (const email of wanted) {
    if (known.has(email.toLowerCase())) continue;
    const sample = targets[0] || (contacts[0] && { contact: contacts[0] });
    if (!sample) fail('contacts.csv に行がないので、テスト送信の差し込みに使う値がありません');
    tests.push({ contact: sample.contact, name: `テスト（${sample.contact.values['氏名']}の行で差し込み）`, email, test: true });
  }
  return { template, targets: [...narrowed, ...tests], skipped: narrowedSkipped, tests };
}

function printPlan(templateName, targets, skipped) {
  console.log(`\nテンプレート: ${templateName}`);
  console.log(`\n■ 送る対象（${targets.length}件）`);
  targets.forEach((t, i) => {
    console.log(`  ${String(i + 1).padStart(3)}. ${t.name} <${t.email}>`);
    console.log(`       件名: ${t.subject}`);
  });
  console.log(`\n■ 送らない対象（${skipped.length}件）`);
  if (skipped.length === 0) console.log('  なし');
  skipped.forEach((s) => console.log(`  - ${s.contact.rowNumber}行目 ${s.name}: ${s.reason}`));
  console.log('');
}

function safeFileName(s) {
  return s.replace(/[\\/:*?"<>|\s]+/g, '_').replace(/_+/g, '_').slice(0, 60);
}

async function composeAll(template, targets, fromName, fromAddress) {
  for (const t of targets) {
    const { subject, body } = render(template, t.contact.values);
    t.subject = subject;
    t.message = await buildMessage({ fromName, fromAddress, to: t.email, subject, text: body });
  }
}

async function cmdPreview(opts) {
  const cfg = loadConfig();
  const { template, targets, skipped } = prepare(opts.template, opts.only);
  await composeAll(template, targets, cfg.fromName, cfg.fromAddress);

  fs.mkdirSync(P.out, { recursive: true });
  for (const f of fs.readdirSync(P.out)) if (f.endsWith('.eml')) fs.unlinkSync(path.join(P.out, f));
  targets.forEach((t, i) => {
    const file = path.join(P.out, `${String(i + 1).padStart(3, '0')}_${safeFileName(t.contact.values['氏名'] || t.email)}.eml`);
    fs.writeFileSync(file, t.message);
  });

  printPlan(opts.template, targets, skipped);
  console.log(`out/ に ${targets.length} 通の .eml を書き出しました（Gmailには何も送っていません）。`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cmdSend(opts) {
  const cfg = loadConfig();
  const { template, targets, skipped } = prepare(opts.template, opts.only);
  if (targets.length === 0) {
    printPlan(opts.template, targets, skipped);
    console.log('送る対象がありません。');
    return;
  }

  const auth = gmail.getSavedClient({ tokenPath: P.token });
  await composeAll(template, targets, cfg.fromName, cfg.fromAddress);

  printPlan(opts.template, targets, skipped);
  console.log(`From: ${cfg.fromName} <${cfg.fromAddress}>（OAuthでログインしたアカウントと同じアドレスにしてください）`);
  console.log(`送信の間隔: ${cfg.intervalSeconds} 秒`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(`${targets.length} 件を送ります。よければ y を入力してください: `)).trim();
  rl.close();
  if (answer !== 'y') {
    console.log('送信を取りやめました。');
    return;
  }

  let sent = 0;
  for (const [i, t] of targets.entries()) {
    if (i > 0 && cfg.intervalSeconds > 0) await sleep(cfg.intervalSeconds * 1000);
    try {
      const res = await gmail.sendRaw(auth, toRaw(t.message), P.token);
      appendSentLog(P.sent, {
        sentAt: new Date().toISOString(),
        to: t.email,
        template: opts.template,
        messageId: res.id,
        ...(t.test ? { test: true } : {}),
      });
      sent += 1;
      console.log(`  送信 ${sent}/${targets.length}: ${t.name} <${t.email}>（id: ${res.id}）`);
    } catch (err) {
      console.error(`\n${t.email} への送信で止めました。送信済みの ${sent} 件は sent.jsonl に記録しています。`);
      throw err;
    }
  }
  console.log(`\n${sent} 件を送りました。sent.jsonl に記録しています。`);
}

async function cmdAuth() {
  if (fs.existsSync(P.token)) fs.unlinkSync(P.token);
  await gmail.runAuthFlow({ credentialsPath: P.credentials, tokenPath: P.token });
  console.log('認証しました。token.json を作りました。');
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      template: { type: 'string' },
      only: { type: 'string', multiple: true, default: [] },
    },
  });
  const opts = { template: values.template, only: values.only.flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean) };
  if (command === 'preview') return cmdPreview(opts);
  if (command === 'send') return cmdSend(opts);
  if (command === 'auth') return cmdAuth();
  fail('使い方: npm run preview|send -- --template <名前> [--only <メール>]  /  npm run auth');
}

main().catch((err) => {
  if (err instanceof gmail.ReauthRequiredError) fail(err.message);
  console.error(err);
  process.exit(1);
});
