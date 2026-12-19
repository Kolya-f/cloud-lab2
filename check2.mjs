// Запуск: node --env-file=.dev.vars check2.mjs <BASE>
import { readFileSync } from "node:fs";
import { MODEL, FOREIGN_CODE } from "./src/access.js";

const BASE = (process.argv[2] ?? "http://localhost:8787").replace(/\/$/, "");
const API = process.env.FIREBASE_API_KEY;
const users = JSON.parse(readFileSync(".test-users.json", "utf8"));
const FOREIGN = FOREIGN_CODE;
const PUBLIC = MODEL === "owner_public", MODER = MODEL === "owner_moderator";

async function signIn({ email, password }) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(`вхід ${email}: ${d.error?.message}`);
  return d.idToken;
}
const [alice, bob, mod] = await Promise.all([signIn(users.alice), signIn(users.bob), signIn(users.mod)]);
const uidOf = (t) => JSON.parse(Buffer.from(t.split(".")[1], "base64url")).sub;

async function call(method, path, { token, body } = {}) {
  const r = await fetch(BASE + path, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { "content-type": "application/json" }) },
    body: body && JSON.stringify(body),
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, cc: r.headers.get("cache-control"), json, text };
}
const ticket = (extra = {}) => ({
  title: "check2 " + new Date().toISOString(), priority: "низький", category: "ПЗ",
  created_at: "2000-01-01T00:00:00Z", resolved: false, hours_spent: 1, ...extra,
});
let passed = 0, total = 0;
const check = (name, ok, info = "") => { total++; if (ok) passed++; console.log(`${ok ? "OK  " : "FAIL"} ${name}${ok ? "" : "  " + info}`); };
console.log(`Модель: ${MODEL}, адреса: ${BASE}`);

const login = await call("GET", "/login");
check("GET /login: 200 і сторінка входу", login.status === 200 && login.text.includes("Google"), login.status);
check("  /login: Cache-Control no-store", login.cc === "no-store", login.cc);

const noTok = await call("GET", "/api/tickets?priority=низький");
check(`GET без токена: ${PUBLIC ? 200 : 401}`, noTok.status === (PUBLIC ? 200 : 401), noTok.status);
check("  відповідь без токена: no-store", noTok.cc === "no-store", noTok.cc);
check("POST без токена: 401", (await call("POST", "/api/tickets", { body: ticket() })).status === 401);
check("POST зі сміттєвим токеном: 401", (await call("POST", "/api/tickets", { token: "abc.def.ghi", body: ticket() })).status === 401);
const [h, p, s] = alice.split(".");
const forged = `${h}.${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, "base64url")), sub: "someone-else" })).toString("base64url")}.${s}`;
check("POST з підробленим payload: 401", (await call("POST", "/api/tickets", { token: forged, body: ticket() })).status === 401);

const mine = await call("POST", "/api/tickets", { token: alice, body: ticket({ owner_uid: uidOf(bob) }) });
check("POST від alice: 201", mine.status === 201, mine.status + " " + mine.text);
check("  відповідь створення: no-store", mine.cc === "no-store", mine.cc);
check("  owner_uid з токена, а не з тіла", mine.json?.owner_uid === uidOf(alice), mine.json?.owner_uid);
const id = mine.json?.id;
await call("POST", "/api/tickets", { token: alice, body: ticket({ resolved: true, hours_spent: 4, category: "мережа" }) });

const own = await call("GET", `/api/tickets/${id}`, { token: alice });
check("власник читає своє: 200", own.status === 200 && own.json?.id === id, own.status);
const other = await call("GET", `/api/tickets/${id}`, { token: bob });
check(`чуже для bob: ${PUBLIC ? 200 : FOREIGN}`, other.status === (PUBLIC ? 200 : FOREIGN), other.status);
check("  чужа відповідь: no-store", other.cc === "no-store", other.cc);
check("неіснуюче звернення: 404", (await call("GET", "/api/tickets/no-such-id-123", { token: alice })).status === 404);

const cm = { author: "alice", body: "тест", at: "2026-11-01T10:00:00Z" };
check("власник коментує: 201", (await call("POST", `/api/tickets/${id}/comments`, { token: alice, body: cm })).status === 201);
const bobCm = await call("POST", `/api/tickets/${id}/comments`, { token: bob, body: { ...cm, author: "bob" } });
check(`bob коментує чуже: ${FOREIGN}`, bobCm.status === FOREIGN, bobCm.status);
const bobRead = await call("GET", `/api/tickets/${id}/comments`, { token: bob });
check(`bob читає коментарі чужого: ${PUBLIC ? 200 : FOREIGN}`, bobRead.status === (PUBLIC ? 200 : FOREIGN), bobRead.status);

const listA = await call("GET", "/api/tickets?priority=низький", { token: alice });
check("список alice містить її звернення", listA.status === 200 && listA.json?.items?.some((t) => t.id === id), listA.status);
const listB = await call("GET", "/api/tickets?priority=низький", { token: bob });
check(`список bob ${PUBLIC ? "містить" : "не містить"} звернення alice`, listB.status === 200 && listB.json?.items?.some((t) => t.id === id) === PUBLIC, listB.status);
const stA = await call("GET", "/api/tickets/stats?category=" + encodeURIComponent("мережа"), { token: alice });
check("статистика alice: 200, ≥1 вирішене, no-store", stA.status === 200 && stA.json?.resolved_count >= 1 && stA.cc === "no-store", stA.text);

if (MODER) {
  check("модератор читає чуже: 200", (await call("GET", `/api/tickets/${id}`, { token: mod })).status === 200);
  check("модератор коментує чуже: 201", (await call("POST", `/api/tickets/${id}/comments`, { token: mod, body: { ...cm, author: "mod" } })).status === 201);
} else {
  const bad = await call("GET", "/api/tickets?priority=нема", { token: alice });
  check("хибний параметр: 400 і no-store", bad.status === 400 && bad.cc === "no-store", bad.status + " " + bad.cc);
  const del = await call("DELETE", `/api/tickets/${id}`, { token: alice });
  check("DELETE: 405 і no-store", del.status === 405 && del.cc === "no-store", del.status + " " + del.cc);
}

const noTokOne = await call("GET", `/api/tickets/${id}`);
check(`GET одного звернення без токена: ${PUBLIC ? 200 : 401}`, noTokOne.status === (PUBLIC ? 200 : 401), noTokOne.status);
const cms = await call("GET", `/api/tickets/${id}/comments`, { token: alice });
check("власник читає свої коментарі: 200, 1 шт.", cms.status === 200 && cms.json?.items?.length === 1, cms.status + " " + cms.text);

console.log(`\nПройшло ${passed} з ${total}`);
process.exit(passed === total ? 0 : 1);
