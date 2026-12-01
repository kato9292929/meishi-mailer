'use strict';

const fs = require('node:fs');

function readSentLog(file) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, i) => {
      try {
        return JSON.parse(line);
      } catch {
        throw new Error(`${file} の${i + 1}行目がJSONとして読めません`);
      }
    });
}

function appendSentLog(file, entry) {
  fs.appendFileSync(file, JSON.stringify(entry) + '\n');
}

module.exports = { readSentLog, appendSentLog };
