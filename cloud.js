import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import { createUserWithEmailAndPassword, getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, getFirestore, query,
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

  return {
    onAccount: (callback) => onAuthStateChanged(auth, callback),
    signIn: (id, password, creating) => {
      const email = id.trim().toLowerCase() + loginSuffix;
      const authenticate = creating ? createUserWithEmailAndPassword : signInWithEmailAndPassword;
      return authenticate(auth, email, password);
    },
    accountName: (account) => account.email?.endsWith(loginSuffix) ?
      account.email.slice(0, -loginSuffix.length) : account.displayName,
    signOut: () => signOut(auth),
    membership: async (uid) => (await getDoc(ref("members", uid))).data(),
    ensureProfile: async (uid, name) => {
      const profile = ref("profiles", uid);
      if (!(await getDoc(profile)).exists()) await setDoc(profile, { name });
    },
    setName: (uid, name) => setDoc(ref("profiles", uid), { name }),
    profiles: async () => (await rows(group("profiles"))).sort((a, b) => a.name.localeCompare(b.name, "ja")),
    following: async (uid) => new Set((await rows(query(group("follows"), where("from", "==", uid)))).map(({ to }) => to)),
    followers: async (uid) => new Set((await rows(query(group("follows"), where("to", "==", uid)))).map(({ from }) => from)),
    follow: (from, to, active) => active ? setDoc(followRef(from, to), { from, to }) : deleteDoc(followRef(from, to)),
    readStates: async (uid, product) => Object.fromEntries(
      (await rows(query(group("records", uid, "items"), where("product", "==", product))))
        .map(({ id, state }) => [id, state])
    ),
    setState: (uid, id, product, state) => setDoc(ref("records", uid, "items", id), { product, state }),
    requests: async (uid, admin) => (await rows(admin ? group("requests") :
      query(group("requests"), where("author", "==", uid))))
      .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0)),
    send: (author, body, url) => addDoc(group("requests"), {
      author, body, url, createdAt: serverTimestamp(), reviewed: false
    }),
    review: (id) => updateDoc(ref("requests", id), { reviewed: true })
  };
}
