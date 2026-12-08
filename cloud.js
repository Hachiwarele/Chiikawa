import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import { createUserWithEmailAndPassword, getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, getFirestore, limit, query,
  serverTimestamp, setDoc, updateDoc, where
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";

const loginSuffix = "@gacha-login.invalid";

export function connect(config) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const ref = (...parts) => doc(db, ...parts);
  const group = (...parts) => collection(db, ...parts);
  const read = async (source) => (await getDocs(source)).docs;
  const rows = async (source) => (await read(source)).map((item) => ({ ...item.data(), id: item.id }));
  const followRef = (from, to) => ref("follows", from + "~" + to);

  const profile = async (uid) => {
    const found = await getDoc(ref("profiles", uid));
    return found.exists() ? { ...found.data(), id: uid } : null;
  };
  const sortProfiles = (people) => people.sort((a, b) => a.name.localeCompare(b.name, "ja"));
  const loginId = (account) => account.email?.endsWith(loginSuffix) ?
    account.email.slice(0, -loginSuffix.length) : null;

  return {
    onAccount: (callback) => onAuthStateChanged(auth, callback),
    signIn: (id, password, creating) => {
      const email = id.trim().toLowerCase() + loginSuffix;
      const authenticate = creating ? createUserWithEmailAndPassword : signInWithEmailAndPassword;
      return authenticate(auth, email, password);
    },
    accountName: (account) => loginId(account) || account.displayName,
    signOut: () => signOut(auth),
    membership: async (uid) => (await getDoc(ref("members", uid))).data(),
    ensureProfile: async (account, name) => {
      const doc = ref("profiles", account.uid);
      const current = await profile(account.uid);
      if (!current) await setDoc(doc, { name });
      const id = loginId(account);
      if (id && current?.loginId !== id) {
        try {
          await updateDoc(doc, { loginId: id });
        } catch (error) {
          // Display name and UID search also work with the original deployed rules.
          if (error.code !== "permission-denied") throw error;
        }
      }
    },
    setName: (uid, name) => setDoc(ref("profiles", uid), { name }, { merge: true }),
    profiles: async (uids) => sortProfiles((await Promise.all([...new Set(uids)].map(profile))).filter(Boolean)),
    searchProfiles: async (term) => {
      const entries = group("profiles");
      const matches = (field, value) => rows(query(entries, where(field, "==", value), limit(10)));
      const [byName, byId, byUid] = await Promise.all([
        matches("name", term),
        /^[A-Za-z0-9_]{3,24}$/.test(term) ? matches("loginId", term.toLowerCase()) : [],
        /^[A-Za-z0-9_-]{20,128}$/.test(term) ? profile(term) : null
      ]);
      return sortProfiles([...new Map([...byName, ...byId, ...(byUid ? [byUid] : [])]
        .map((person) => [person.id, person])).values()]);
    },
    following: async (uid) => new Set((await rows(query(group("follows"), where("from", "==", uid)))).map(({ to }) => to)),
    followers: async (uid) => new Set((await rows(query(group("follows"), where("to", "==", uid)))).map(({ from }) => from)),
    follow: (from, to, active) => active ? setDoc(followRef(from, to), { from, to }) : deleteDoc(followRef(from, to)),
    readStates: async (uid, product) => {
      const items = group("records", uid, "items");
      const source = product === undefined ? items : query(items, where("product", "==", product));
      return Object.fromEntries((await rows(source)).map(({ id, state }) => [id, state]));
    },
    setState: (uid, id, product, state) => {
      const item = ref("records", uid, "items", id);
      return state === null ? deleteDoc(item) : setDoc(item, { product, state });
    },
    requests: async (uid, admin) => (await rows(admin ? group("requests") :
      query(group("requests"), where("author", "==", uid))))
      .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0)),
    send: (author, body, url) => addDoc(group("requests"), {
      author, body, url, createdAt: serverTimestamp(), reviewed: false
    }),
    review: (id) => updateDoc(ref("requests", id), { reviewed: true })
  };
}
