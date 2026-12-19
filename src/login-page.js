export const loginHtml = (projectId, apiKey) => `<!doctype html>
<html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Вхід</title>
<style>
 body{font:16px system-ui;max-width:520px;margin:40px auto;padding:0 16px}
 input,button{font:inherit;padding:8px;margin:4px 0;width:100%;box-sizing:border-box}
 pre{white-space:pre-wrap;word-break:break-all;background:#f3f3f3;padding:8px}
</style></head><body>
<h1>Вхід</h1>
<div id="out"><p>Ви не увійшли.</p></div>
<div id="forms">
 <button id="google">Увійти через Google</button>
 <hr>
 <input id="email" type="email" placeholder="email">
 <input id="pass" type="password" placeholder="пароль (мін. 6 символів)">
 <button id="signin">Увійти</button>
 <button id="signup">Зареєструватися</button>
</div>
<div id="signed" hidden>
 <button id="whoami">Перевірити API</button>
 <button id="copy">Копіювати ID token</button>
 <button id="signout">Вийти</button>
 <pre id="res"></pre>
</div>
<script type="module">
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
const app = initializeApp({
  apiKey: "${apiKey}",
  authDomain: "${projectId}.firebaseapp.com",
  projectId: "${projectId}",
});
const auth = getAuth(app);
const $ = (id) => document.getElementById(id);
const show = (m) => { $("out").innerHTML = ""; const p = document.createElement("p"); p.textContent = m; $("out").append(p); };
const run = (f) => f().catch((e) => show("Помилка: " + e.code));
$("google").onclick = () => run(() => signInWithPopup(auth, new GoogleAuthProvider()));
$("signin").onclick = () => run(() => signInWithEmailAndPassword(auth, $("email").value, $("pass").value));
$("signup").onclick = () => run(() => createUserWithEmailAndPassword(auth, $("email").value, $("pass").value));
$("signout").onclick = () => signOut(auth);
$("whoami").onclick = () => run(async () => {
  const t = await auth.currentUser.getIdToken();
  const r = await fetch("/api/tickets/stats?category=ПЗ", { headers: { authorization: "Bearer " + t } });
  $("res").textContent = r.status + " cache-control: " + r.headers.get("cache-control") + "\\n" + await r.text();
});
$("copy").onclick = () => run(async () => {
  await navigator.clipboard.writeText(await auth.currentUser.getIdToken());
  show("ID token скопійовано");
});
onAuthStateChanged(auth, (u) => {
  $("forms").hidden = !!u;
  $("signed").hidden = !u;
  show(u ? "Ви увійшли: " + (u.email ?? u.uid) + " (uid " + u.uid + ")" : "Ви не увійшли.");
});
</script></body></html>`;
