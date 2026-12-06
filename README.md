# ちいかわ ガチャ手帳

公開先は https://hachiwarele.github.io/Chiikawa/ 。GitHub Pages の設定は `main` ブランチの `/(root)` を指定します。

## 商品を追加する

使用できる写真とタイトル、税込価格（円）、種類名、任意の出典URLを送って登録を依頼してください。
GitHubへ直接追加する場合は、写真を `images/` に置き、`gacha.json` の配列へ次の形式で追加してください。

```json
{
  "id": "sample-001",
  "title": "商品タイトル",
  "price": 400,
  "image": "./images/sample-001.webp",
  "source": "https://example.com/",
  "variants": [
    { "id": "chiikawa", "name": "ちいかわ" },
    { "id": "hachiware", "name": "ハチワレ" }
  ]
}
```

商品と各種類のIDには英数字、ハイフン、アンダースコアを使い、記録を引き継ぐため登録後は変更しないでください。種類数は自動で表示します。価格未発表なら `null` にできます。商品情報と写真は公開されます。

## Firebaseを設定する

Firebase未設定時は公開カタログを閲覧でき、4択はそのブラウザに保存されます。カタログが空の場合はお試し用の架空商品を表示します。実際のアカウント間共有を始めるには以下を設定します。

1. SparkプランのFirebaseプロジェクトでWebアプリを登録し、公開用Web設定を `firebase-config.js` に貼り付けます。秘密鍵やサービスアカウント情報はこのリポジトリに追加しないでください。
2. Authentication の「ログイン方法」で「メール／パスワード」を有効にします。メールリンクや匿名認証は不要です。
3. Cloud Firestoreを本番環境モードで作成し、ルール画面に `firestore.rules` を貼り付けて公開します。CLIを使用する場合は `firebase deploy --only firestore:rules --project PROJECT_ID` でも反映できます。
4. アプリで「新規登録」からログインIDとパスワードを作ると、アカウント画面に招待用UIDが表示されます。Firebase Consoleで `members/{招待用UID}` を作り、文字列フィールド `role` に管理者は `admin`、友達は `member` を設定します。その後、対象ユーザーはアプリを再読み込みします。
5. 招待を取り消す場合は該当者の `members` と `profiles` のドキュメントをコンソールで削除します。 `members` を削除するとそのアカウントのアクセス権が失われます。

ログインIDに `@gacha-login.invalid` を付けた値を、Firebase Authentication上のアカウント識別子として使います。実際のメールアドレス登録はありません。パスワードを忘れた場合、管理者が本人確認後に Firebase Admin SDK の `updateUser(uid, { password: newPassword })` で同じアカウントのパスワードを再設定できます。以前のGoogleログインのアカウントに記録がある場合は、新規登録の前に管理者へ連絡してください。記録は既存UIDに紐づいています。

## リクエストとDot

招待メンバーは「リクエスト」から投稿でき、管理者には同じページで全件と未確認件数が表示されます。投稿者には自分の分が見えます。Dotには公開のガチャ情報ページを定期チェックするよう別途依頼できます。受信箱の監視を試す場合は、管理者用にログインした状態でDotがページにアクセスできるか確認してください。自動通知の設定やDotアカウントの連携はこのリポジトリの外で行います。
