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
let noticeTimer;
let activePage;
let authPending = Boolean(firebaseConfig);
let collectionVersion = 0;
let catalogFailed = false;
let collectionDirty = false;
let expandedProduct = null;
let collectionFocus = null;
let collectionRecords = null;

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

function icon(name) {
  const glyph = element("span", name, "icon");
  glyph.setAttribute("aria-hidden", "true");
  return glyph;
}

function notice(message, temporary = false) {
  clearTimeout(noticeTimer);
  const status = $("status");
  status.dataset.kind = temporary ? "success" : "error";
  status.replaceChildren();
  if (message) status.append(icon(temporary ? "check" : "warning"), element("span", message));
  if (temporary) noticeTimer = setTimeout(() => notice(""), 3300);
}

function openAccount() {
  if ($("detail").open) $("detail").close();
  renderAccount();
  if (!$("login").open) $("login").showModal();
}

function gateContent(container, message) {
  const row = element("div", "", "gate-content");
  row.append(icon(authPending ? "account_circle" : container.dataset.icon || "account_circle"),
    element("p", message, authPending ? "loading-copy" : undefined));
  if (firebaseConfig && !authPending && cloud) row.append(action(user ? "アカウント" : "ログイン", openAccount, "outline"));
  container.replaceChildren(row);
}

async function run(button, callback) {
  const hadFocus = document.activeElement === button;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  const dialog = button.closest("dialog");
  dialog?.querySelector(".action-error")?.remove();
  try {
    await callback();
  } catch (error) {
    console.error(error);
    const message = "操作を完了できませんでした。接続とアクセス権を確認して、もう一度お試しください。";

    if (dialog?.open) {
      const feedback = element("p", message, "notice error action-error");
      feedback.setAttribute("role", "alert");
      dialog.append(feedback);
      feedback.scrollIntoView({ block: "nearest" });
    } else {
      notice(message);
    }
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    if (hadFocus && button.isConnected && document.activeElement === document.body &&
        !button.closest("[hidden]") && (!dialog || dialog.open)) {
      button.focus({ preventScroll: true });
    }
  }
}

function route(focus = false) {
  const pages = ["catalog", "collection", "friends", "requests"];
  const target = location.hash.slice(1);
  const page = pages.includes(target) ? target : "catalog";
  for (const name of pages) {
    $(name).hidden = name !== page;
  }
  document.querySelectorAll(".nav a").forEach((link) => {
    if (link.hash === "#" + page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (focus && page !== activePage) {
    window.scrollTo(0, 0);
    $(page + "-title").focus({ preventScroll: true });
  }
  activePage = page;
  if (page === "collection") {
    refreshCollection();
    return;
  }
  if (page !== "catalog") loadPage(page);
}

function formattedPrice(product) {
  return product.price == null ? "価格未発表" : product.price.toLocaleString("ja-JP") + "円";
}

function metadata(product) {
  return "全" + product.variants.length + "種　·　" + formattedPrice(product);
}

function picture(product, detail = false, eager = false) {
  if (!product.image) {
    const art = element("span", "", "art");
    art.dataset.tone = product.tone ?? 0;
    art.setAttribute("aria-hidden", "true");
    return art;
  }
  const image = element("img", "", detail ? "detail-photo" : "");
  image.src = product.image;
  image.decoding = "async";
  image.alt = product.title + "の商品写真";
  if (!detail && !eager) image.loading = "lazy";
  return image;
}

function searchText(text) {
  return text.normalize("NFKC").toLocaleLowerCase("ja");
}

function emptyState(message, { glyph = "grid_view", button, error = false } = {}) {
  const state = element("div", "", error ? "empty error" : "empty");
  state.append(icon(glyph), element("p", message));
  if (button) state.append(button);
  return state;
}

function loadingState(message) {
  const state = element("p", message, "loading-state");
  state.setAttribute("role", "status");
  return state;
}

function renderCatalog() {
  if (!catalogLoaded) return;
  const search = $("search");
  const query = searchText(search.value.trim());
  const matches = catalog.filter((product) =>
    [product.title, ...product.variants.map(({ name }) => name)].some((name) => searchText(name).includes(query))
  );
  $("count").textContent = matches.length + "件";
  const cards = $("cards");
  cards.setAttribute("aria-busy", "false");
  cards.replaceChildren(...matches.map((product, index) => {
    const card = action("", () => openProduct(product), "card");
    card.setAttribute("aria-haspopup", "dialog");
    const media = element("span", "", "card-media");
    const copy = element("span", "", "card-copy");
    const meta = element("span", "", "card-meta");
    meta.append(element("span", "全" + product.variants.length + "種"), element("span", formattedPrice(product), "card-price"));
    media.setAttribute("aria-hidden", "true");
    media.append(picture(product, false, index < 3));
    const arrow = element("span", "", "card-arrow");
    arrow.append(icon("chevron_right"));
    copy.append(element("span", product.title, "card-title"), meta, arrow);
    card.append(media, copy);
    return card;
  }));
  if (!matches.length) {
    const reset = query ? action("検索をクリア", () => {
      search.value = "";
      renderCatalog();
      search.focus();
    }, "outline") : undefined;
    cards.append(emptyState(query ? "一致するガチャがありません。" : "ガチャはまだ登録されていません。",
      { glyph: query ? "search" : "grid_view", button: reset }));
  }
}

function renderCollection(list, states) {
  if (!catalog.length) {
    list.replaceChildren(emptyState("ガチャはまだ登録されていません。"));
    return;
  }
  const compact = $("collection-view").querySelector(":checked").value === "compact";
  list.replaceChildren(...catalog.map((product) => {
    const thumb = element("span", "", "collection-thumb");
    thumb.setAttribute("aria-hidden", "true");
    thumb.append(picture(product));
    const records = element("ul", "", "collection-variants");
    let owned = 0;
    for (const variant of product.variants) {
      const state = states[stateId(product, variant)];
      if (state === "owned") owned++;
      const row = element("li", "", "collection-variant");
      const badge = element("span", labels[state] || "未設定", "tag");
      badge.dataset.state = state ?? "unset";
      row.append(element("span", variant.name), badge);
      records.append(row);
    }
    const count = element("p", "所持 " + owned + " / " + product.variants.length + "種", "meta");
    const openDetails = () => {
      collectionFocus = product.id;
      return openProduct(product);
    };
    if (compact) {
      const panel = element("details", "", "panel collection-product collection-compact");
      panel.name = "collection-products";
      panel.dataset.product = product.id;
      panel.open = expandedProduct === product.id;
      const summary = element("summary", "", "collection-product-head collection-summary");
      const caption = element("span", "", "collection-caption");
      const countLabel = element("span", count.textContent, "meta");
      caption.append(element("span", product.title, "collection-summary-title"), countLabel);
      summary.append(thumb, caption, icon("expand_more"));
      const body = element("div", "", "collection-expanded");
      const showDetails = action("商品詳細を開く", openDetails, "outline collection-detail-action");
      showDetails.setAttribute("aria-haspopup", "dialog");
      body.append(records, showDetails);
      panel.append(summary, body);
      panel.addEventListener("toggle", () => {
        if (!panel.isConnected) return;
        if (panel.open) {
          expandedProduct = product.id;
          for (const other of list.querySelectorAll("details[open]")) {
            if (other !== panel) other.open = false;
          }
        } else if (expandedProduct === product.id) {
          expandedProduct = null;
        }
      });
      return panel;
    }
    const article = element("article", "", "panel collection-product");
    article.dataset.product = product.id;
    const header = element("div", "", "collection-product-head");
    const info = element("div");
    const heading = element("h2");
    const title = action("", openDetails, "collection-product-title");
    title.setAttribute("aria-haspopup", "dialog");
    title.append(element("span", product.title), icon("arrow_forward"));
    heading.append(title);
    info.append(heading, count);
    header.append(thumb, info);
    article.append(header, records);
    return article;
  }));
}

async function refreshCollection(restoreFocus = null) {
  const version = ++collectionVersion;
  collectionRecords = null;
  const gate = $("collection-gate");
  const content = $("collection-content");
  const list = $("collection-list");
  const picker = $("collection-owner");
  const allowed = Boolean(member) || !firebaseConfig;
  gate.hidden = allowed;
  content.hidden = !allowed;
  if (!allowed) {
    gateContent(gate, accessMessage());
    list.replaceChildren();
    return;
  }

  const followed = profiles.filter(({ id }) => follows.has(id));
  const requested = picker.value;
  picker.replaceChildren(new Option("自分", ""),
    ...followed.map(({ id, name }) => new Option(name, id)));
  const target = followed.some(({ id }) => id === requested) ? requested : "";
  picker.value = target;
  if (!catalogLoaded) {
    list.setAttribute("aria-busy", String(!catalogFailed));
    if (catalogFailed) {
      list.replaceChildren(emptyState("ガチャ一覧を読み込めませんでした。", {
        glyph: "warning", error: true, button: action("再試行", refreshCatalog, "outline")
      }));
    } else {
      list.replaceChildren(loadingState("ガチャ一覧を読み込んでいます…"));
    }
    return;
  }

  list.setAttribute("aria-busy", "true");
  if (!restoreFocus) list.replaceChildren(loadingState("記録を読み込んでいます…"));
  try {
    const states = firebaseConfig ? await cloud.readStates(target || user.uid) : localStates();
    if (version === collectionVersion) {
      collectionRecords = states;
      const active = document.activeElement;
      const restore = restoreFocus && activePage === "collection" &&
        (active === document.body || active.closest("[data-product]")?.dataset.product === restoreFocus);
      renderCollection(list, states);
      if (restore) {
        [...list.children].find((node) => node.dataset.product === restoreFocus)
          ?.querySelector(".collection-detail-action, .collection-product-title")?.focus({ preventScroll: true });
      }
    }
  } catch (error) {
    if (version !== collectionVersion) return;
    console.error(error);
    list.replaceChildren(emptyState("記録を読み込めませんでした。", {
      glyph: "warning", error: true, button: action("再試行", () => refreshCollection(), "outline")
    }));
  } finally {
    if (version === collectionVersion) list.setAttribute("aria-busy", "false");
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
  const header = element("div", "", "dialog-header");
  const close = action("", () => $("detail").close(), "close");
  close.append(icon("close"));
  close.setAttribute("aria-label", "閉じる");
  close.autofocus = true;
  const title = element("h2", product.title);
  title.id = "detail-title";
  header.append(title, close);

  const overview = element("div", "", "product-overview");
  const zoom = icon("zoom_in");
  const media = product.image ? action("", () => {
    const expanded = overview.classList.toggle("is-expanded");
    media.setAttribute("aria-expanded", String(expanded));
    media.setAttribute("aria-label", expanded ? "商品写真を縮小" : "商品写真を拡大");
    zoom.textContent = expanded ? "zoom_out" : "zoom_in";
    $("detail").scrollTop = 0;
  }, "detail-media") : element("div", "", "detail-media");
  if (product.image) {
    media.setAttribute("aria-expanded", "false");
    media.setAttribute("aria-label", "商品写真を拡大");
  }
  media.append(picture(product, true));
  if (product.image) media.append(zoom);
  const info = element("div");
  info.append(element("p", metadata(product), "meta"));
  const source = safeLink(product.source, "商品ページを開く");
  if (source) {
    source.className = "source-link";
    source.append(icon("open_in_new"));
    info.append(source);
  }
  overview.append(media, info);
  body.append(header, overview);
  if (firebaseConfig && !member) {
    const note = element("div", "", "notice overview-note");
    gateContent(note, authPending ? "アカウント情報を確認しています…" : user ?
      "記録するには管理者からの招待が必要です。" : "ログインすると所持や欲しいものを記録できます。");
    body.append(note);
  }

  const lineup = element("div", "", "lineup-heading");
  const lineupTitle = element("div", "", "lineup-title");
  lineupTitle.append(element("h3", "ラインナップ"));
  lineup.append(lineupTitle);
  const progressCopy = element("p", "", "progress-copy");
  const progress = element("progress");
  progress.max = Math.max(product.variants.length, 1);
  progress.setAttribute("aria-label", "所持している種類");
  if (member || !firebaseConfig) {
    lineupTitle.append(progressCopy);
    lineup.append(progress);
  }
  const records = element("div", "", "variants");
  const savedMessage = element("p", "", "visually-hidden");
  savedMessage.setAttribute("role", "status");
  body.append(lineup, records, savedMessage);
  const dialog = $("detail");
  dialog.querySelector(".action-error")?.remove();
  $("detail-inner").replaceChildren(body);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  const person = user?.uid;
  let own = firebaseConfig ? {} : localStates();
  let friends = [];
  if (cloud && member) {
    records.setAttribute("aria-busy", "true");
    records.append(loadingState("記録を読み込んでいます…"));
    const [ownResult, ...friendResults] = await Promise.allSettled([
      cloud.readStates(person, product.id),
      ...profiles.filter(({ id }) => follows.has(id)).map(async (profile) => ({
        ...profile,
        states: await cloud.readStates(profile.id, product.id)
      }))
    ]);
    if (ownResult.status === "rejected") {
      console.error(ownResult.reason);
      if (version === selectionVersion) {
        records.setAttribute("aria-busy", "false");
        records.replaceChildren(emptyState("記録を読み込めませんでした。", {
          glyph: "warning", error: true, button: action("再試行", () => openProduct(product), "outline")
        }));
      }
      return;
    }
    own = ownResult.value;
    friends = friendResults.filter(({ status }) => status === "fulfilled").map(({ value }) => value);
    if (version === selectionVersion && friendResults.some(({ status }) => status === "rejected")) {
      lineup.append(element("p", "一部の友達の記録を読み込めませんでした。", "meta"));
    }
  }
  if (version !== selectionVersion || !$("detail").open) return;
  const updateProgress = () => {
    if (!progress.isConnected) return;
    const states = product.variants.map((variant) => own[stateId(product, variant)]);
    const owned = states.filter((state) => state === "owned").length;
    const wanted = states.filter((state) => state === "want" || state === "interested").length;
    progress.value = owned;
    progressCopy.textContent = "所持 " + owned + " / " + states.length + "種　·　欲しい " + wanted + "種";
  };
  updateProgress();
  records.setAttribute("aria-busy", "false");
  records.replaceChildren(...product.variants.map((variant) => {
    const row = element("div", "", "variant");
    const choices = element("div", "", "record-choices");
    choices.setAttribute("role", "group");
    choices.setAttribute("aria-label", variant.name + "の記録");
    const id = stateId(product, variant);
    const current = element("p", "", "record-status");
    current.hidden = Boolean(firebaseConfig && !member);
    const update = () => {
      current.textContent = labels[own[id]] || "未設定";
      current.dataset.state = own[id] || "unset";
      for (const button of choices.children) {
        button.setAttribute("aria-pressed", String(button.dataset.state === own[id]));
      }
    };
    let confirmationTimer;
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
          updateProgress();
          const confirmation = nextState === null ? "記録を解除しました" : "保存しました";
          savedMessage.textContent = variant.name + "：" + confirmation;
          current.replaceChildren(icon("check"), element("span", confirmation));
          current.classList.remove("confirmed");
          requestAnimationFrame(() => current.classList.add("confirmed"));
          clearTimeout(confirmationTimer);
          confirmationTimer = setTimeout(() => {
            current.classList.remove("confirmed");
            update();
          }, 1400);
          if (activePage === "collection" && !$("collection-owner").value) {
            collectionDirty = $("detail").open;
            if (!collectionDirty) refreshCollection();
          }
        } finally {
          buttons.forEach((choice) => { choice.disabled = false; });
        }
      }, "choice");
      button.dataset.state = state;
      button.disabled = Boolean(firebaseConfig && !member);
      choices.append(button);
    }
    update();
    const variantHeader = element("div", "", "variant-header");
    variantHeader.append(element("h4", variant.name), current);
    row.append(variantHeader, choices);
    const friendRecords = element("div", "", "friend-records");
    for (const friend of friends) {
      const state = friend.states[id];
      if (labels[state]) {
        const tag = element("span", friend.name + "：" + labels[state], "tag");
        tag.dataset.state = state;
        friendRecords.append(tag);
      }
    }
    if (friendRecords.childElementCount) row.append(friendRecords);
    return row;
  }));
}

function credentialsForm(info, creating = false) {
  $("login-title").textContent = creating ? "新規登録" : "ログイン";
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
  const feedback = element("p", "", "notice error");
  feedback.setAttribute("role", "alert");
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
    submit.setAttribute("aria-busy", "true");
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
      submit.removeAttribute("aria-busy");
      toggle.disabled = false;
    }
  });
}

function renderAccount() {
  $("login").querySelector(".action-error")?.remove();
  $("login-title").textContent = "アカウント";
  $("account-label").textContent = user ? "アカウント" : "ログイン";
  const info = $("account-info");
  info.replaceChildren();
  if (!firebaseConfig) {
    info.append(element("p", "お試しモードです。ログインと友達との共有はFirebase設定後に使えます。"));
  } else if (authPending) {
    info.append(loadingState("アカウント情報を確認しています…"));
  } else if (!cloud) {
    info.append(element("p", "ログイン機能を読み込めませんでした。", "notice error"));
  } else if (!user) {
    credentialsForm(info);
  } else {
    info.append(element("h3", profiles.find(({ id }) => id === user.uid)?.name || cloud.accountName(user) || "ログイン中"));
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
  const name = element("span", "", "person-name");
  const avatar = element("span", Array.from(profile.name)[0], "avatar");
  avatar.setAttribute("aria-hidden", "true");
  name.append(avatar, element("span", profile.name));
  row.append(name);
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
  if (searched && !searchResults.length) output.append(element("p", "一致するメンバーが見つかりません。", "empty-inline"));
}

function accessMessage() {
  if (!firebaseConfig) return "共有機能はFirebaseの設定後に使えます。";
  if (authPending) return "アカウント情報を確認しています…";
  return user ? "管理者からの招待が必要です。" : "ログインすると利用できます。";
}

async function refreshPage(page) {
  const allowed = Boolean(member);
  $(page + "-content").hidden = !allowed;
  const gatePanel = $(page + "-gate");
  gatePanel.hidden = allowed;
  if (!allowed) {
    gateContent(gatePanel, accessMessage());
    return;
  }
  if (page === "friends") {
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
      if (!people.length) $(target).append(element("p", "まだいません。", "empty-inline"));
    }
    return;
  }
  const inbox = $("inbox");
  if (!inbox.childElementCount) inbox.append(loadingState("リクエストを読み込んでいます…"));
  const uid = user.uid;
  const admin = member.role === "admin";
  const messages = await cloud.requests(uid, admin);
  const authors = await cloud.profiles(messages.map(({ author }) => author));
  if (uid !== user?.uid || !member) return;
  const inboxHead = element("div", "", "inbox-head");
  inboxHead.append(element("h2", admin ? "受信箱" : "送信済み"));
  if (admin) {
    const unread = messages.filter(({ reviewed }) => !reviewed).length;
    inboxHead.append(element("span", "未確認 " + unread + "件", unread ? "tag is-new" : "tag"));
  }
  inbox.replaceChildren(inboxHead);
  if (!messages.length) inbox.append(element("p", "リクエストはまだありません。", "empty-inline"));
  for (const message of messages) {
    const row = element("article", "", "message");
    const name = authors.find(({ id }) => id === message.author)?.name || "メンバー";
    const date = message.createdAt?.toDate().toLocaleString("ja-JP") || "";
    const heading = element("div", "", "message-head");
    heading.append(element("h3", name), element("span", message.reviewed ? "確認済み" : "未確認",
      message.reviewed ? "tag" : "tag is-new"));
    row.append(heading, element("p", date, "meta"), element("p", message.body, "message-body"));
    const actions = element("div", "", "message-actions");
    const link = safeLink(message.url, "商品ページを開く");
    if (link) actions.append(link);
    if (admin && !message.reviewed) actions.append(action("確認済みにする", async () => {
      await cloud.review(message.id);
      await refreshPage("requests");
    }, "outline"));
    if (actions.childElementCount) row.append(actions);
    inbox.append(row);
  }
}

async function loadPage(page) {
  const content = $(page + "-content");
  const uid = user?.uid;
  content.querySelector(".page-error")?.remove();
  if (member) {
    content.setAttribute("aria-busy", "true");
    if (page === "friends") {
      for (const id of ["following", "followers"]) {
        if (!$(id).childElementCount) $(id).append(loadingState("読み込んでいます…"));
      }
    }
  }
  try {
    await refreshPage(page);
  } catch (error) {
    if (uid !== user?.uid) return;
    console.error(error);
    content.querySelectorAll(".loading-state").forEach((node) => node.remove());
    const feedback = emptyState("情報を読み込めませんでした。", {
      glyph: "warning", error: true, button: action("再試行", () => loadPage(page), "outline")
    });
    feedback.classList.add("page-error");
    feedback.setAttribute("role", "alert");
    content.prepend(feedback);
  } finally {
    if (uid === user?.uid) content.removeAttribute("aria-busy");
  }
}

$("detail").addEventListener("close", () => {
  selected = null;
  selectionVersion++;
  if (collectionDirty && activePage === "collection") refreshCollection(collectionFocus);
  collectionDirty = false;
  collectionFocus = null;
});
$("account").addEventListener("click", openAccount);
$("search").addEventListener("input", renderCatalog);
$("collection-owner").addEventListener("change", () => refreshCollection());
const collectionView = $("collection-view");
try {
  if (localStorage.getItem("gacha-collection-view") === "full") {
    collectionView.querySelector('[value="full"]').checked = true;
  }
} catch {
  // The view switch also works when browser storage is unavailable.
}
collectionView.addEventListener("change", () => {
  const view = collectionView.querySelector(":checked").value;
  try {
    localStorage.setItem("gacha-collection-view", view);
  } catch {
    // Keep the current view for this page.
  }
  if (collectionRecords !== null) renderCollection($("collection-list"), collectionRecords);
});
window.addEventListener("hashchange", () => route(true));
document.querySelector(".skip-link").addEventListener("click", (event) => {
  event.preventDefault();
  $("main").focus();
});

const viewport = window.visualViewport;
function updateKeyboardLayout() {
  const keyboardInset = viewport && viewport.scale === 1
    ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0;
  document.documentElement.style.setProperty("--keyboard-inset", keyboardInset + "px");
  document.body.classList.toggle("keyboard-open", keyboardInset > 100);
}
viewport?.addEventListener("resize", updateKeyboardLayout);
viewport?.addEventListener("scroll", updateKeyboardLayout);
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
    notice("表示名を保存しました。", true);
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
    notice("リクエストを送信しました。", true);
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
    const updated = products.length || firebaseConfig ? products : demoCatalog;
    const changed = !catalogLoaded || JSON.stringify(catalog) !== JSON.stringify(updated);
    catalog = updated;
    $("demo").hidden = catalog !== demoCatalog;
    catalogLoaded = true;
    if (changed) {
      renderCatalog();
      if (activePage === "collection") refreshCollection();
    }
  } catch (error) {
    console.error(error);
    if (!catalogLoaded) {
      catalogFailed = true;
      if (activePage === "collection") refreshCollection();
      $("cards").setAttribute("aria-busy", "false");
      $("cards").replaceChildren(emptyState("ガチャ一覧を読み込めませんでした。", {
        glyph: "warning", error: true, button: action("再試行", refreshCatalog, "outline")
      }));
    }
  } finally {
    loadingCatalog = false;
  }
}

route();
refreshCatalog();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    refreshCatalog();
    if (activePage === "collection" && catalogLoaded && !$("detail").open) refreshCollection();
  }
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) refreshCatalog();
});

if (firebaseConfig) {
  import("./cloud.js?v=20261207-collection").then(async ({ connect }) => {
    cloud = await connect(firebaseConfig);
    cloud.onAccount(async (account) => {
      const previousUid = user?.uid;
      authPending = Boolean(account);
      user = account;
      member = null;
      profiles = [];
      follows = new Set();
      searchResults = [];
      searched = false;
      $("friend-search").reset();
      $("profile-form").reset();
      $("request-form").reset();
      $("inbox").replaceChildren();
      collectionVersion++;
      collectionDirty = false;
      expandedProduct = null;
      collectionRecords = null;
      $("collection-owner").value = "";
      $("collection-list").replaceChildren();
      if (selected && previousUid && previousUid !== account?.uid) $("detail").close();
      renderAccount();
      route();
      if (!account) {
        if (selected && $("detail").open) openProduct(selected);
        return;
      }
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
        if ($("login").open) $("login").close();
      } catch (error) {
        if (user !== account) return;
        console.error(error);
        notice("アカウント情報を読み込めませんでした。");
      } finally {
        if (user === account) {
          authPending = false;
          renderAccount();
          route();
          if (selected && $("detail").open) openProduct(selected);
        }
      }
    });
  }).catch((error) => {
    authPending = false;
    renderAccount();
    route();
    if (selected && $("detail").open) openProduct(selected);
    console.error(error);
    notice("Firebaseに接続できませんでした。");
  });
}
