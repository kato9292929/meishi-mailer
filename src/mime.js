'use strict';

const MailComposer = require('nodemailer/lib/mail-composer');

/**
 * RFC 2822 のメッセージを組み立てる。日本語の件名・表示名は RFC 2047 でエンコードされ、
 * 本文は UTF-8 の text/plain になる。
 */
function buildMessage({ fromName, fromAddress, to, subject, text }) {
  const mail = new MailComposer({
    from: { name: fromName, address: fromAddress },
    to,
    subject,
    text,
    textEncoding: 'base64',
  });
  return new Promise((resolve, reject) => {
    mail.compile().build((err, message) => (err ? reject(err) : resolve(message)));
  });
}

/** Gmail API の users.messages.send の raw に入れる base64url 文字列 */
function toRaw(message) {
  return Buffer.from(message).toString('base64url');
}

module.exports = { buildMessage, toRaw };
