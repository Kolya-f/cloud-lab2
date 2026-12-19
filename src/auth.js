// Перевірка Firebase ID token. owner_uid береться ТІЛЬКИ звідси (поле sub токена).
import { createRemoteJWKSet, jwtVerify } from "jose";

const JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")
);

export async function verifyIdToken(request, env) {
  const m = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "");
  if (!m) return null;
  try {
    const { payload } = await jwtVerify(m[1], JWKS, {
      algorithms: ["RS256"],
      issuer: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
      audience: env.FIREBASE_PROJECT_ID,
    });
    if (!payload.sub) return null;
    return { uid: payload.sub, email: payload.email ?? null, claims: payload };
  } catch {
    return null;
  }
}

export const requireAuth = async (c, next) => {
  const user = await verifyIdToken(c.req.raw, c.env);
  if (!user) return c.json({ error: "потрібен дійсний ID token" }, 401);
  c.set("user", user);
  await next();
};

export const optionalAuth = async (c, next) => {
  c.set("user", await verifyIdToken(c.req.raw, c.env));
  await next();
};
