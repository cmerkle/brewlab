// The path as Express's router matches it: case-insensitively and with an optional trailing slash. The demo's block list and
// the admin-only list test this form, so "/API/Brew-Photos/" can't slip past a pattern written for "/api/brew-photos".
export const routePath = (p: string): string => {
  const lower = p.toLowerCase();
  const trimmed = lower.replace(/\/+$/, "");
  return trimmed || "/";
};
