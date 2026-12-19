import { Hono } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";
import { firestore, fromDoc, toFields, where, and } from "./firestore.js";
import { loginHtml } from "./login-page.js";
import { requireAuth, optionalAuth } from "./auth.js";
import { readNeedsAuth, readScope, canRead, canWrite, FOREIGN_CODE } from "./access.js";

const PAGE_SIZE = 25;
const PRIORITIES = ["низький", "середній", "високий", "критичний"];
const CATEGORIES = ["мережа", "обліковий запис", "ПЗ", "обладнання"];

// owner_uid у схемі немає: zod відкидає зайві поля, клієнт його підставити не може.
const Ticket = z.object({
  title: z.string(),
  priority: z.enum(PRIORITIES),
  category: z.enum(CATEGORIES),
  created_at: z.string().datetime(),
  resolved: z.boolean(),
  hours_spent: z.number().min(0).max(500),
});
const Comment = z.object({ author: z.string(), body: z.string(), at: z.string().datetime() });
const ListQuery = z.object({
  priority: z.enum(PRIORITIES),
  limit: z.coerce.number().int().min(1).max(100).default(PAGE_SIZE),
  offset: z.coerce.number().int().min(0).default(0),
});
const StatsQuery = z.object({ category: z.enum(CATEGORIES) });

const valid = (target, schema) => validator(target, (value, c) => {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    return c.json({ error: `${issue.path.join(".")}: ${issue.message}` }, 400);
  }
  return result.data;
});

const app = new Hono();

// Кожна відповідь (200, 4xx, 5xx, /login) має no-store.
app.use("*", async (c, next) => {
  await next();
  c.res.headers.set("cache-control", "no-store");
});
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "внутрішня помилка" }, 500, { "cache-control": "no-store" });
});

app.get("/login", (c) => c.html(loginHtml(c.env.FIREBASE_PROJECT_ID, c.env.FIREBASE_API_KEY)));

// Читання: токен потрібен, крім моделі з публічним читанням. Запис: завжди токен.
app.use("/api/*", async (c, next) => {
  if (c.req.method === "GET" && !readNeedsAuth) return optionalAuth(c, next);
  if (["GET", "POST"].includes(c.req.method)) return requireAuth(c, next);
  await next();
});

const withScope = (user, ...filters) => {
  const uid = readScope(user ?? {});
  return and(...filters, ...(uid ? [where("owner_uid", "EQUAL", uid)] : []));
};

// Запит 1
app.get("/api/tickets", valid("query", ListQuery), async (c) => {
  const q = c.req.valid("query");
  const rows = await firestore(c.env, ":runQuery", {
    structuredQuery: {
      from: [{ collectionId: "tickets" }],
      where: withScope(c.get("user"), where("resolved", "EQUAL", false), where("priority", "EQUAL", q.priority)),
      orderBy: [{ field: { fieldPath: "created_at" }, direction: "ASCENDING" },
                { field: { fieldPath: "__name__" }, direction: "ASCENDING" }],
      offset: q.offset, limit: q.limit,
    },
    explainOptions: { analyze: true },
  });
  const items = rows.filter((r) => r.document).map((r) => fromDoc(r.document));
  c.header("x-read-count", String(rows.at(-1).explainMetrics?.executionStats?.readOperations ?? ""));
  return c.json({ items, next_offset: items.length === q.limit ? q.offset + q.limit : null });
});

const num = (v) => (!v || "nullValue" in v) ? null : Number("integerValue" in v ? v.integerValue : v.doubleValue);
const round2 = (x) => (x === null ? null : Math.round(x * 100) / 100);

// Запит 2
app.get("/api/tickets/stats", valid("query", StatsQuery), async (c) => {
  const q = c.req.valid("query");
  const res = await firestore(c.env, ":runAggregationQuery", {
    structuredAggregationQuery: {
      structuredQuery: {
        from: [{ collectionId: "tickets" }],
        where: withScope(c.get("user"), where("resolved", "EQUAL", true), where("category", "EQUAL", q.category)),
      },
      aggregations: [
        { alias: "n", count: {} },
        { alias: "total", sum: { field: { fieldPath: "hours_spent" } } },
        { alias: "mean", avg: { field: { fieldPath: "hours_spent" } } },
      ],
    },
  });
  const f = res[0].result.aggregateFields;
  return c.json({
    category: q.category,
    resolved_count: num(f.n) ?? 0,
    total_hours: round2(num(f.total) ?? 0),
    avg_hours: round2(num(f.mean)),
  });
});

async function getTicket(c) {
  const doc = await firestore(c.env, `/tickets/${c.req.param("id")}`);
  return doc && fromDoc(doc);
}
const notFound = (c) => c.json({ error: "звернення немає" }, 404);
const foreign = (c) => c.json({ error: "немає доступу" }, FOREIGN_CODE);

app.get("/api/tickets/:id", async (c) => {
  const t = await getTicket(c);
  if (!t) return notFound(c);
  return canRead(c.get("user") ?? {}, t) ? c.json(t) : foreign(c);
});

// Запит 3
app.get("/api/tickets/:id/comments", async (c) => {
  const t = await getTicket(c);
  if (!t) return notFound(c);
  if (!canRead(c.get("user") ?? {}, t)) return foreign(c);
  const rows = await firestore(c.env, `/tickets/${c.req.param("id")}:runQuery`, {
    structuredQuery: {
      from: [{ collectionId: "comments" }],
      orderBy: [{ field: { fieldPath: "at" }, direction: "ASCENDING" },
                { field: { fieldPath: "__name__" }, direction: "ASCENDING" }],
    },
  });
  return c.json({ items: rows.filter((r) => r.document).map((r) => fromDoc(r.document)) });
});

// owner_uid додається лише з перевіреного токена.
app.post("/api/tickets", valid("json", Ticket), async (c) => {
  const body = { ...c.req.valid("json"), owner_uid: c.get("user").uid };
  const doc = await firestore(c.env, "/tickets", { fields: toFields(body) });
  return c.json(fromDoc(doc), 201);
});

app.post("/api/tickets/:id/comments", valid("json", Comment), async (c) => {
  const t = await getTicket(c);
  if (!t) return notFound(c);
  if (!canWrite(c.get("user"), t)) return foreign(c);
  const path = `/tickets/${c.req.param("id")}/comments`;
  const doc = await firestore(c.env, path, { fields: toFields(c.req.valid("json")) });
  return c.json(fromDoc(doc), 201);
});

app.on(["PUT", "PATCH", "DELETE"], "/api/*", (c) => c.json({ error: "метод не підтримується" }, 405));
export default app;
