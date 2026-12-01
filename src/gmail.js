'use strict';

// 認証の流れは公式の Node.js クイックスタートに合わせている。
// https://developers.google.com/workspace/gmail/api/quickstart/nodejs
const fs = require('node:fs');
const { authenticate } = require('@google-cloud/local-auth');
const { google } = require('googleapis');

// スコープは gmail.send（Sensitive）だけにする。
// users.getProfile は gmail.send では呼べない（gmail.readonly / gmail.metadata 等が要る）ので、
// From のアドレスは config.json の fromAddress を使う。
const SCOPES = ['https://www.googleapis.com/auth/gmail.send'];

class ReauthRequiredError extends Error {}

function loadSavedCredentials(tokenPath) {
  if (!fs.existsSync(tokenPath)) return null;
  return google.auth.fromJSON(JSON.parse(fs.readFileSync(tokenPath, 'utf8')));
}

function saveCredentials(client, credentialsPath, tokenPath) {
  const keys = JSON.parse(fs.readFileSync(credentialsPath, 'utf8'));
  const key = keys.installed || keys.web;
  if (!client.credentials.refresh_token) {
    throw new Error(
      'リフレッシュトークンが返りませんでした。https://myaccount.google.com/connections でこのアプリのアクセスを削除してから、もう一度 npm run auth を実行してください。',
    );
  }
  const payload = {
    type: 'authorized_user',
    client_id: key.client_id,
    client_secret: key.client_secret,
    refresh_token: client.credentials.refresh_token,
  };
  fs.writeFileSync(tokenPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
}

/** ブラウザでログインし、token.json を作る */
async function runAuthFlow({ credentialsPath, tokenPath }) {
  if (!fs.existsSync(credentialsPath)) {
    throw new Error(`${credentialsPath} がありません。Google Cloud コンソールで作った Desktop app のOAuthクライアントのJSONを置いてください。`);
  }
  const client = await authenticate({ scopes: SCOPES, keyfilePath: credentialsPath });
  saveCredentials(client, credentialsPath, tokenPath);
  return client;
}

function getSavedClient({ tokenPath }) {
  const client = loadSavedCredentials(tokenPath);
  if (!client) throw new ReauthRequiredError(`${tokenPath} がありません。先に npm run auth を実行してください。`);
  return client;
}

function isInvalidGrant(err) {
  const data = err && err.response && err.response.data;
  return (
    (data && (data.error === 'invalid_grant' || data.error?.status === 'invalid_grant')) ||
    /invalid_grant/.test(String(err && err.message))
  );
}

function reauthMessage(tokenPath) {
  return [
    'Googleの認証が切れています（invalid_grant）。',
    'OAuth同意画面が External / Testing の場合、リフレッシュトークンは7日で失効します。',
    `${tokenPath} を消して、npm run auth をやり直してください。`,
  ].join('\n');
}

async function withReauthHint(promise, tokenPath) {
  try {
    return await promise;
  } catch (err) {
    if (isInvalidGrant(err)) throw new ReauthRequiredError(reauthMessage(tokenPath));
    throw err;
  }
}

async function sendRaw(auth, raw, tokenPath) {
  const gmail = google.gmail({ version: 'v1', auth });
  const res = await withReauthHint(gmail.users.messages.send({ userId: 'me', requestBody: { raw } }), tokenPath);
  return res.data;
}

module.exports = {
  SCOPES,
  ReauthRequiredError,
  runAuthFlow,
  getSavedClient,
  sendRaw,
  isInvalidGrant,
};
