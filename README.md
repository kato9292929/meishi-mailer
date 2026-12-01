# meishi-mailer

名刺一覧から書き出したCSVを読み、一人ずつ宛名などを差し込んだメールを、既存のGmailアカウントから Gmail API（`users.messages.send`）で送るCLI。送ったメールはそのアカウントの送信済みに残る。

## 準備

1. Node.js 20以上で `npm install`
2. Google Cloud コンソールで Gmail API を有効にし、Desktop app のOAuthクライアントのJSONを `credentials.json` として置く
3. 名刺一覧のCSVを `contacts.csv` として置く（見出しは `contacts.example.csv` と同じ）
4. `config.example.json` をコピーして `config.json` を作る
   - `fromName`：送信者の表示名
   - `fromAddress`：OAuthでログインするGmailアカウントのアドレス
   - `intervalSeconds`：1通ごとの送信間隔（秒）
5. `npm run auth`（ブラウザのあるMac上で実行し、送信に使うアカウントを選んで許可する）

スコープは `https://www.googleapis.com/auth/gmail.send` だけを使う。`users.getProfile` はこのスコープでは呼べないため、From のアドレスは `config.json` の `fromAddress` を使う。

## テンプレート

`templates/<名前>.md` に置く。1行目が `subject: 件名`、空行のあとが本文。CSVの見出し名をそのまま `{{氏名}}` `{{会社・団体}}` `{{部署・役職}}` のように差し込める。例は `templates/sample.md`。

## コマンド

```bash
npm run preview -- --template <名前>
```

差し込み後のメールを `out/<連番>_<氏名>.eml` に書き出し、宛先・件名の一覧と、送らない対象を理由つきで表示する。Gmailには何も送らない。送らない対象は次のとおり。

- メール欄が空（「—」も空として扱う）・形式が不正
- 同じアドレスの重複（先に出てきた行だけを送る）
- `sent.jsonl` で同じテンプレートを送信済みのアドレス

```bash
npm run send -- --template <名前>
```

preview と同じ対象を表示し、`y` を入力したときだけ送る。送るたびに `sent.jsonl` に日時・宛先・テンプレート名・Gmailのメッセージ ID を追記する。途中で失敗したらそこで止まり、それまでに送った分は記録に残る。

```bash
npm run send -- --template <名前> --only you@example.com
```

`--only` で宛先を絞る（繰り返し指定、またはカンマ区切りで複数可）。CSVにないアドレスを指定した場合は、送る対象の先頭行の値で差し込んだテスト送信になる。

```bash
npm run auth
```

認証だけを行い `token.json` を作り直す。OAuth同意画面が External / Testing の場合、リフレッシュトークンは7日で失効する。送信時に `invalid_grant` が返ったら、このコマンドをやり直す。

## テスト

```bash
npm test
```

## Gitに入れないもの

`credentials.json` `token.json` `contacts.csv` `out/` `sent.jsonl` `config.json`
