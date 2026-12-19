import { writeFileSync, existsSync } from "node:fs";
import { SignJWT, importPKCS8 } from "jose";
import { MODEL } from "./src/access.js";

const API = process.env.FIREBASE_API_KEY;
if (!API) throw new Error("немає FIREBASE_API_KEY у .dev.vars");
if (existsSync(".test-users.json")) { console.log(".test-users.json уже є"); process.exit(0); }
const stamp = Date.now().toString(36);
const users = {
  alice: { email: `alice.${stamp}@example.test`, password: "Test-pass-123" },
  bob:   { email: `bob.${stamp}@example.test`,   password: "Test-pass-123" },
  mod:   { email: `mod.${stamp}@example.test`,   password: "Test-pass-123" },
};
const idt = "https://identitytoolkit.googleapis.com/v1";
for (const u of Object.values(users)) {
  const r = await fetch(`${idt}/accounts:signUp?key=${API}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: u.email, password: u.password, returnSecureToken: true }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(`signUp ${u.email}: ${d.error?.message}`);
  u.uid = d.localId;
}
if (MODEL === "owner_moderator") {
  const key = JSON.parse(process.env.GCP_SA_KEY);
  const now = Math.floor(Date.now() / 1000);
  const jwt = await new SignJWT({ scope: "https://www.googleapis.com/auth/cloud-platform" })
    .setProtectedHeader({ alg: "RS256" }).setIssuer(key.client_email)
    .setAudience("https://oauth2.googleapis.com/token").setIssuedAt(now).setExpirationTime(now + 3600)
    .sign(await importPKCS8(key.private_key, "RS256"));
  const t = await (await fetch("https://oauth2.googleapis.com/token", { method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }) })).json();
  const r = await fetch(`${idt}/projects/${key.project_id}/accounts:update`, {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${t.access_token}` },
    body: JSON.stringify({ localId: users.mod.uid, customAttributes: JSON.stringify({ moderator: true }) }),
  });
  if (!r.ok) throw new Error("claim moderator: " + await r.text());
}
writeFileSync(".test-users.json", JSON.stringify(users, null, 2));
console.log("Створено:", Object.keys(users).join(", "));
