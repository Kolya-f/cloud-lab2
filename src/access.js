// Модель доступу варіанта. Змінити MODEL і FOREIGN_CODE за карткою варіанта.
//   "owner"           лише власник
//   "owner_public"    власник пише й читає; читати може будь-хто
//   "owner_moderator" власник пише й читає; модератор (claim moderator=true) читає й змінює все
export const MODEL = "owner";
export const FOREIGN_CODE = 404;   // код відповіді на чужий запис: 403 або 404

export const isModerator = (user) => user?.claims?.moderator === true;
export const readNeedsAuth = MODEL !== "owner_public";

export function readScope(user) {
  if (MODEL === "owner_public") return null;
  if (MODEL === "owner_moderator" && isModerator(user)) return null;
  return user.uid;
}
export function canRead(user, doc) {
  if (MODEL === "owner_public") return true;
  return doc.owner_uid === user.uid || (MODEL === "owner_moderator" && isModerator(user));
}
export function canWrite(user, doc) {
  return doc.owner_uid === user.uid || (MODEL === "owner_moderator" && isModerator(user));
}
