'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { simpleParser } = require('./helpers');

const { parseContacts } = require('../src/contacts');
const { parseTemplate, render, unknownVariables } = require('../src/template');
const { classify, checkEmail } = require('../src/targets');
const { buildMessage, toRaw } = require('../src/mime');
const { readSentLog, appendSentLog } = require('../src/sentlog');

const HEADER = '氏名,会社・団体,部署・役職,メール,電話,住所,Web・SNS,メモ';

test('CSVの読み込み：BOM・引用符内の改行とカンマ・前後の空白', () => {
  const csv = '﻿' + HEADER + '\n' +
    '山田 太郎,株式会社A,"営業部, 部長",taro@example.com,—,東京都,—,"1行目\n2行目"\n' +
    '佐藤 花子 , 株式会社B ,,hanako@example.co.jp,,,,\n';
  const rows = parseContacts(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].rowNumber, 2);
  assert.equal(rows[0].values['部署・役職'], '営業部, 部長');
  assert.equal(rows[0].values['メモ'], '1行目\n2行目');
  assert.equal(rows[1].values['氏名'], '佐藤 花子');
  assert.equal(rows[1].values['会社・団体'], '株式会社B');
});

test('CSVの読み込み：見出しが足りなければエラー', () => {
  assert.throws(() => parseContacts('氏名,メール\nA,a@example.com\n'), /必要な見出し/);
});

test('テンプレート：件名と本文の分割、差し込み', () => {
  const t = parseTemplate('subject: {{会社・団体}} {{氏名}}様\n\n{{氏名}}様\n\n本文です。\n');
  assert.equal(t.subject, '{{会社・団体}} {{氏名}}様');
  const out = render(t, { 氏名: '山田 太郎', '会社・団体': '株式会社A' });
  assert.equal(out.subject, '株式会社A 山田 太郎様');
  assert.equal(out.body, '山田 太郎様\n\n本文です。\n');
});

test('テンプレート：CRLFでも読める、書式違反はエラー', () => {
  assert.equal(parseTemplate('subject: 件名\r\n\r\n本文\r\n').body, '本文\n');
  assert.throws(() => parseTemplate('件名\n\n本文'), /subject/);
  assert.throws(() => parseTemplate('subject: 件名\n本文'), /2行目/);
});

test('テンプレート：CSVにない変数を検出する', () => {
  const t = parseTemplate('subject: {{氏名}}\n\n{{会社名}} {{ 部署・役職 }}\n');
  assert.deepEqual(unknownVariables(t, ['氏名', '部署・役職']), ['会社名']);
});

test('アドレスの判定', () => {
  assert.equal(checkEmail('a.b+c@example.co.jp').ok, true);
  assert.equal(checkEmail('').reason, 'メール欄が空');
  assert.equal(checkEmail('—').reason, 'メール欄が空');
  assert.match(checkEmail('Takumi_Kuronaga@…（ドメイン判読不可）').reason, /形式が不正/);
  assert.equal(checkEmail('a@b').ok, false);
  assert.equal(checkEmail('a@example.com / b@example.com').ok, false);
  assert.equal(checkEmail('a..b@example.com').ok, false);
});

test('除外の判定：空・不正・重複・送信済み', () => {
  const csv = HEADER + '\n' +
    'A,,,a@example.com,,,,\n' +
    'B,,,,,,,\n' +
    'C,,,c@…,,,,\n' +
    'D,,,A@Example.com,,,,\n' +
    'E,,,e@example.com,,,,\n' +
    'F,,,f@example.com,,,,\n';
  const contacts = parseContacts(csv);
  const sentEntries = [
    { to: 'e@example.com', template: 'hello' },
    { to: 'f@example.com', template: 'other' },
  ];
  const { targets, skipped } = classify(contacts, { templateName: 'hello', sentEntries });
  assert.deepEqual(targets.map((t) => t.email), ['a@example.com', 'f@example.com']);
  assert.deepEqual(
    skipped.map((s) => [s.name, s.reason]),
    [
      ['B', 'メール欄が空'],
      ['C', 'メールの形式が不正（c@…）'],
      ['D', '同じアドレスの重複（2行目と同じ）'],
      ['E', 'テンプレート「hello」で送信済み'],
    ],
  );
});

test('MIME：日本語の件名・表示名をRFC 2047でエンコードし、本文はUTF-8のtext/plain', async () => {
  const msg = await buildMessage({
    fromName: '加藤 太郎',
    fromAddress: 'sender@example.com',
    to: 'taro@example.com',
    subject: '株式会社A 山田 太郎様',
    text: '山田 太郎様\n\nお世話になっております。\n',
  });
  const raw = msg.toString('utf8');
  const head = raw.split('\r\n\r\n')[0];
  // ヘッダーはASCIIだけ
  assert.match(head, /^[\x00-\x7F]*$/);
  assert.match(head, /^Subject: =\?UTF-8\?[BQ]\?/m);
  assert.match(head, /^From: =\?UTF-8\?[BQ]\?.+\?= <sender@example\.com>$/m);
  assert.match(head, /^To: taro@example\.com$/m);
  assert.match(head, /^Content-Type: text\/plain; charset=utf-8$/m);

  const parsed = simpleParser(raw);
  assert.equal(parsed.subject, '株式会社A 山田 太郎様');
  assert.equal(parsed.fromName, '加藤 太郎');
  assert.equal(parsed.text, '山田 太郎様\n\nお世話になっております。\n');

  // base64url（Gmail API の raw）
  const r = toRaw(msg);
  assert.match(r, /^[A-Za-z0-9_-]+$/);
  assert.equal(Buffer.from(r, 'base64url').toString('utf8'), raw);
});

test('送信記録：追記と読み込み', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meishi-'));
  const file = path.join(dir, 'sent.jsonl');
  assert.deepEqual(readSentLog(file), []);
  appendSentLog(file, { to: 'a@example.com', template: 't', messageId: '1' });
  appendSentLog(file, { to: 'b@example.com', template: 't', messageId: '2' });
  assert.deepEqual(readSentLog(file).map((e) => e.messageId), ['1', '2']);
});
