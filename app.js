import { firebaseConfig } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const labels = { owned: "所持", missing: "未所持", want: "とても欲しい", interested: "少し欲しい" };
const demoCatalog = [
  { id: "demo-1", title: "おでかけマスコット", price: 400, names: ["ちいかわ", "ハチワレ", "うさぎ", "モモンガ"] },
  { id: "demo-2", title: "おやすみフィギュア", price: 500, names: ["ちいかわ", "ハチワレ", "うさぎ"] },
  { id: "demo-3", title: "おやつキーホルダー", price: 300, names: ["ちいかわ", "ハチワレ", "うさぎ", "モモンガ", "ラッコ"] }
].map(({ names, ...product }, tone) => ({
  ...product, tone, variants: names.map((name, index) => ({ id: String(index), name }))
}));

let catalog = [];
let cloud;
let user = null;
let member = null;
let profiles = [];
let follows = new Set();
let searchResults = [];
let searched = false;
let selected = null;
let selectionVersion = 0;

function element(tag, value, css) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (css) node.className = css;
  return node;
}

function action(label, callback, css) {
  const button = element("button", label, css);
  button.type = "button";
  button.addEventListener("click", () => run(button, callback));
  return button;
}

function notice(message) {
  $("status").hidden = !message;
  $("status").textContent = message;
}

async function run(button, callback) {
  button.disabled = true;
  try {
    await callback();
  } catch (error) {
    console.error(error);
    const message = "操作を完了できませんでした。接続とアクセス権を確認して、もう一度お試しください。";
    notice(message);
    const dialog = button.closest("dialog");
    if (dialog?.open) {
      dialog.querySelector(".action-error")?.remove();
      const feedback = element("p", message, "notice action-error");
      feedback.setAttribute("role", "alert");
      dialog.append(feedback);
    }
  } finally {
    button.disabled = false;
  }
}

function route() {
  const page = ["friends", "requests"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "catalog";
  for (const name of ["catalog", "friends", "requests"]) {
    $(name).hidden = name !== page;
  }
  document.querySelectorAll("nav a").forEach((link) => {
    if (link.hash === "#" + page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (page !== "catalog") refreshPage(page).catch((error) => {
    console.error(error);
    notice("情報を読み込めませんでした。");
  });
}

function metadata(product) {
  const price = product.price == null ? "価格未発表" : product.price.toLocaleString("ja-JP") + "円";
  return "全" + product.variants.length + "種　·　" + price;
}

function picture(product, detail = false) {
  if (!product.image) {
    const art = element("div", "", "art");
    art.dataset.tone = product.tone ?? 0;
    art.setAttribute("aria-hidden", "true");
    return art;
  }
  const image = element("img", "", detail ? "detail-photo" : "");
  image.src = product.image;
  image.alt = product.title + "の商品写真";
  if (!detail) image.loading = "lazy";
  return image;
}

function renderCatalog() {
  const query = $("search").value.trim().toLowerCase();
  const matches = catalog.filter((product) =>
    [product.title, ...product.variants.map(({ name }) => name)].some((name) => name.toLowerCase().includes(query))
  );
  $("count").textContent = matches.length + "件";
  $("cards").replaceChildren(...matches.map((product) => {
    const card = action("", () => openProduct(product), "card");
    const copy = element("div", "", "card-copy");
    copy.append(element("h3", product.title), element("p", metadata(product), "meta"));
    card.append(picture(product), copy);
    return card;
  }));
  if (!matches.length) {
    $("cards").append(element("p", query ? "一致するガチャがありません。" : "ガチャはまだ登録されていません。", "empty"));
  }
}

function stateId(product, variant) {
  return product.id + "~" + variant.id;
}

function localStates() {
  try {
    return JSON.parse(localStorage.getItem("gacha-states-v1")) || {};
  } catch {
    return {};
  }
}

function safeLink(url, label) {
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (!["https:", "http:"].includes(parsed.protocol)) return null;
  const link = element("a", label);
  link.href = parsed.href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

async function openProduct(product) {
  selected = product;
  const version = ++selectionVersion;
  const body = element("div", "", "dialog-body");
  const close = action("×", () => $("detail").close(), "close");
  close.setAttribute("aria-label", "閉じる");
  body.append(close);
  const title = element("h2", product.title);
  title.id = "detail-title";
  body.append(title, element("p", metadata(product), "meta"), picture(product, true));
  const source = safeLink(product.source, "商品ページを開く");
  if (source) body.append(source);
  if (firebaseConfig && !member) body.append(element("p", "記録するには、招待済みのアカウントでログインしてください。", "notice"));
  const records = element("div");
  body.append(records);
  $("detail-inner").replaceChildren(body);
  if (!$("detail").open) $("detail").showModal();
  const person = user?.uid;
  let own = firebaseConfig ? {} : localStates();
  let friends = [];
  if (cloud && member) {
    records.textContent = "記録を読み込み中…";
    [own, friends] = await Promise.all([
      cloud.readStates(person, product.id),
      Promise.all(profiles.filter(({ id }) => follows.has(id)).map(async (profile) => ({
        ...profile,
        states: await cloud.readStates(profile.id, product.id)
      })))
    ]).catch((error) => {
      if (version === selectionVersion) records.textContent = "記録を読み込めませんでした。開き直して再試行してください。";
      console.error(error);
      return [null, []];
    });
  }
  if (version !== selectionVersion || !$("detail").open || !own) return;
  records.replaceChildren(...product.variants.map((variant) => {
    const row = element("div", "", "variant");
    const choices = element("div", "", "choices");
    const id = stateId(product, variant);
    const current = element("p", "", "friend-states");
    const update = () => {
      current.textContent = "自分の記録：" + (labels[own[id]] || "未設定");
      for (const button of choices.children) {
        button.setAttribute("aria-pressed", String(button.dataset.state === own[id]));
      }
    };
    for (const [state, label] of Object.entries(labels)) {
      const button = action(label, async () => {
        const buttons = Array.from(choices.children);
        buttons.forEach((choice) => { choice.disabled = true; });
        try {
          const nextState = own[id] === state ? null : state;
          if (cloud && member && person === user?.uid) {
            await cloud.setState(person, id, product.id, nextState);
          } else if (!firebaseConfig) {
            const states = localStates();
            if (nextState === null) delete states[id];
            else states[id] = nextState;
            localStorage.setItem("gacha-states-v1", JSON.stringify(states));
          } else return;
          if (nextState === null) delete own[id];
          else own[id] = nextState;
          update();
        } finally {
          buttons.forEach((choice) => { choice.disabled = false; });
        }
      }, "choice");
      button.dataset.state = state;
      button.disabled = Boolean(firebaseConfig && !member);
      choices.append(button);
    }
    update();
    row.append(element("h3", variant.name), choices, current);
    for (const friend of friends) {
      if (labels[friend.states[id]]) row.append(element("p", friend.name + "：" + labels[friend.states[id]], "friend-states"));
    }
    return row;
  }));
}

function credentialsForm(info, creating = false) {
  const form = element("form", "", "credentials");
  const idLabel = element("label", "ログインID");
  const id = element("input");
  id.name = "username";
  id.autocomplete = "username";
  id.autocapitalize = "none";
  id.spellcheck = false;
  id.required = true;
  id.pattern = "[A-Za-z0-9_]{3,24}";
  id.maxLength = 24;
  id.title = "半角英数字とアンダースコアで3〜24文字";
  idLabel.append(id);
  const passwordLabel = element("label", "パスワード");
  const password = element("input");
  password.type = "password";
  password.name = "password";
  password.autocomplete = creating ? "new-password" : "current-password";
  password.required = true;
  if (creating) password.minLength = 8;
  passwordLabel.append(password);
  const submit = element("button", creating ? "アカウントを作成" : "ログイン");
  const feedback = element("p");
  feedback.setAttribute("role", "status");
  feedback.hidden = true;
  form.append(idLabel, passwordLabel);
  if (creating) form.append(element("p", "IDは半角英数字と _ で3〜24文字。パスワードは8文字以上。"));
  const toggle = element("button", creating ? "ログインに戻る" : "新規登録", "outline");
  toggle.type = "button";
  toggle.addEventListener("click", () => {
    info.replaceChildren();
    credentialsForm(info, !creating);
    info.querySelector("input").focus();
  });
  const buttons = element("div", "", "choices");
  buttons.append(submit, toggle);
  form.append(buttons, feedback);
  info.append(form);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    toggle.disabled = true;
    feedback.hidden = true;
    try {
      await cloud.signIn(id.value, password.value, creating);
    } catch (error) {
      const messages = {
        "auth/email-already-in-use": "そのIDは使われています。別のIDを選んでください。",
        "auth/weak-password": "別のパスワードを選んでください。",
        "auth/password-does-not-meet-requirements": "パスワードが設定条件を満たしていません。",
        "auth/too-many-requests": "試行回数が多すぎます。少し待ってから再試行してください。",
        "auth/network-request-failed": "接続できませんでした。通信環境を確認してください。",
        "auth/operation-not-allowed": "管理者がログイン方法を設定中です。",
        "auth/configuration-not-found": "管理者がログイン方法を設定中です。"
      };
      feedback.textContent = messages[error.code] ??
        (creating ? "登録できませんでした。入力内容を確認してください。" : "ログインIDかパスワードを確認してください。");
      feedback.hidden = false;
    } finally {
      password.value = "";
      submit.disabled = false;
      toggle.disabled = false;
    }
  });
}

function renderAccount() {
  $("account").textContent = user ? "アカウント" : "ログイン";
  const info = $("account-info");
  info.replaceChildren();
  if (!firebaseConfig) {
    info.append(element("p", "お試しモードです。ログインと友達との共有はFirebase設定後に使えます。"));
  } else if (!cloud) {
    info.append(element("p", "ログイン機能を読み込めませんでした。"));
  } else if (!user) {
    credentialsForm(info);
  } else {
    info.append(element("p", profiles.find(({ id }) => id === user.uid)?.name || cloud.accountName(user) || "ログイン中"));
    if (!member) {
      info.append(element("p", "招待を待っています。この招待用UIDを管理者に共有してください。"));
      info.append(element("code", user.uid));
      info.append(action("IDをコピー", async () => {
        await navigator.clipboard.writeText(user.uid);
        info.querySelector(".copied")?.remove();
        info.append(element("p", "コピーしました。", "copied"));
      }, "outline"));
    }
    info.append(action("ログアウト", () => cloud.signOut(), "outline"));
  }
}

function personRow(profile, toggle = false) {
  const row = element("div", "", "row");
  row.append(element("span", profile.name));
  if (toggle) {
    const following = follows.has(profile.id);
    row.append(action(following ? "フォローを解除" : "フォローする", async () => {
      const uid = user.uid;
      await cloud.follow(uid, profile.id, !following);
      if (uid !== user?.uid || !member) return;
      if (following) follows.delete(profile.id); else follows.add(profile.id);
      await refreshPage("friends");
    }, following ? "outline" : undefined));
  }
  return row;
}

function renderFriendResults() {
  const output = $("people");
  output.replaceChildren(...searchResults.map((profile) => personRow(profile, true)));
  if (searched && !searchResults.length) output.append(element("p", "一致するメンバーが見つかりません。"));
}

async function refreshPage(page) {
  const allowed = Boolean(member);
  const gate = !firebaseConfig ? "共有機能はFirebaseの設定後に使えます。" :
    user ? "管理者からの招待が必要です。" : "ログインすると利用できます。";
  if (page === "friends") {
    $("profile-form").hidden = !allowed;
    $("friend-search").hidden = !allowed;
    if (!allowed) {
      $("people").replaceChildren(element("p", gate, "notice"));
      $("following").replaceChildren();
      $("followers").replaceChildren();
      return;
    }
    renderFriendResults();
    const uid = user.uid;
    const [followingIds, followerIds] = await Promise.all([cloud.following(uid), cloud.followers(uid)]);
    const currentProfiles = await cloud.profiles([uid, ...followingIds, ...followerIds]);
    if (uid !== user?.uid || !member) return;
    follows = followingIds;
    profiles = currentProfiles;
    $("profile-form").elements.name.value = profiles.find(({ id }) => id === uid)?.name || "";
    renderFriendResults();
    for (const [target, ids] of [["following", follows], ["followers", followerIds]]) {
      const people = profiles.filter(({ id }) => ids.has(id));
      $(target).replaceChildren(...people.map((profile) => personRow(profile, target === "following")));
      if (!people.length) $(target).append(element("p", "まだいません。"));
    }
    return;
  }
  $("request-form").hidden = !allowed;
  const inbox = $("inbox");
  inbox.replaceChildren();
  if (!allowed) {
    inbox.append(element("p", gate, "notice"));
    return;
  }
  const uid = user.uid;
  const admin = member.role === "admin";
  const messages = await cloud.requests(uid, admin);
  const authors = await cloud.profiles(messages.map(({ author }) => author));
  if (uid !== user?.uid || !member) return;
  inbox.replaceChildren(element("h2", admin ? "受信箱" : "送信済み"));
  if (admin) inbox.append(element("p", "未確認 " + messages.filter(({ reviewed }) => !reviewed).length + "件"));
  if (!messages.length) inbox.append(element("p", "リクエストはまだありません。"));
  for (const message of messages) {
    const row = element("article", "", "message");
    const name = authors.find(({ id }) => id === message.author)?.name || "メンバー";
    const date = message.createdAt?.toDate().toLocaleString("ja-JP") || "";
    row.append(element("h3", name), element("p", date + (message.reviewed ? "　確認済み" : "　未確認"), "meta"),
      element("p", message.body));
    const link = safeLink(message.url, "商品ページを開く");
    if (link) row.append(link);
    if (admin && !message.reviewed) row.append(action("確認済みにする", async () => {
      await cloud.review(message.id);
      await refreshPage("requests");
    }, "outline"));
    inbox.append(row);
  }
}

$("detail").addEventListener("close", () => { selected = null; selectionVersion++; });
$("account").addEventListener("click", () => { renderAccount(); $("login").showModal(); });
$("search").addEventListener("input", renderCatalog);
window.addEventListener("hashchange", route);
$("friend-search").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const input = form.elements.query;
  const term = input.value.trim();
  if (!member || !term) return;
  run(form.querySelector("button"), async () => {
    const uid = user.uid;
    const results = await cloud.searchProfiles(term);
    if (uid !== user?.uid || !member || input.value.trim() !== term) return;
    searchResults = results.filter(({ id }) => id !== uid);
    searched = true;
    renderFriendResults();
  });
});
$("friend-search").elements.query.addEventListener("input", () => {
  searchResults = [];
  searched = false;
  renderFriendResults();
});
$("profile-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const name = form.elements.name.value.trim();
  if (!member || !name) return;
  run(form.querySelector("button"), async () => {
    await cloud.setName(user.uid, name);
    await refreshPage("friends");
    renderAccount();
    notice("表示名を保存しました。");
  });
});
$("request-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const body = form.elements.body.value.trim();
  const url = form.elements.url.value.trim();
  if (!member || !body) return;
  if (url && !safeLink(url, "")) {
    notice("商品ページには http または https のURLを入力してください。");
    return;
  }
  run(form.querySelector("button"), async () => {
    await cloud.send(user.uid, body, url);
    form.reset();
    notice("リクエストを送信しました。");
    await refreshPage("requests");
  });
});

let loadingCatalog = false;
let catalogLoaded = false;

async function refreshCatalog() {
  if (loadingCatalog) return;
  loadingCatalog = true;
  try {
    const response = await fetch("./gacha.json", { cache: "no-store" });
    if (!response.ok) throw Error("Catalog HTTP " + response.status);
    const products = await response.json();
    if (!Array.isArray(products)) throw Error("Invalid catalog");
    catalog = products.length || firebaseConfig ? products : demoCatalog;
    $("demo").hidden = catalog !== demoCatalog;
    if (!catalogLoaded && $("status").textContent === "ガチャ一覧を読み込めませんでした。") notice("");
    renderCatalog();
    catalogLoaded = true;
  } catch (error) {
    console.error(error);
    if (!catalogLoaded) notice("ガチャ一覧を読み込めませんでした。");
  } finally {
    loadingCatalog = false;
  }
}

route();
refreshCatalog();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refreshCatalog();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) refreshCatalog();
});

if (firebaseConfig) {
  import("./cloud.js?v=20261206-clear-record").then(async ({ connect }) => {
    cloud = await connect(firebaseConfig);
    cloud.onAccount(async (account) => {
      user = account;
      member = null;
      profiles = [];
      follows = new Set();
      searchResults = [];
      searched = false;
      $("friend-search").reset();
      if (selected) $("detail").close();
      renderAccount();
      route();
      if (!account) return;
      try {
        const membership = await cloud.membership(account.uid);
        if (user !== account || !membership) return;
        await cloud.ensureProfile(account, (cloud.accountName(account) || "メンバー").slice(0, 30));
        const following = await cloud.following(account.uid);
        const people = await cloud.profiles([account.uid, ...following]);
        if (user !== account) return;
        member = membership;
        profiles = people;
        follows = following;
        renderAccount();
        if ($("login").open) $("login").close();
        route();
      } catch (error) {
        console.error(error);
        notice("アカウント情報を読み込めませんでした。");
      }
    });
  }).catch((error) => {
    console.error(error);
    notice("Firebaseに接続できませんでした。");
  });
}
