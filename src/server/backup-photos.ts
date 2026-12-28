import fs from "node:fs";
import path from "node:path";
import { BREW_PHOTO_PATH, GEAR_PHOTO_PATH } from "../shared/brew-photos.js";
import { imageKind } from "./auth.js";
import { UPLOAD_DIR } from "./db.js";

export const RESTORE_LIMIT = 50 * 1024 * 1024;
const MEDIA_LIMIT = 36 * 1024 * 1024;
const FILE_LIMIT = 15 * 1024 * 1024;
const BAG_PHOTO = /^\/uploads\/bag-(?:u\d+-)?[a-f0-9]{32}\.(?:jpg|png)$/;

type PhotoRows = { inventory_items?: unknown; gear_items?: unknown; coffee_filters?: unknown; brews?: unknown };
type EmbeddedPhoto = { photo: string; data: string };

function referencedPhotos(rows: PhotoRows): Set<string> {
  const refs = new Set<string>();
  const bags = Array.isArray(rows.inventory_items) ? rows.inventory_items : [];
  const brews = Array.isArray(rows.brews) ? rows.brews : [];
  for (const bag of bags) {
    if (typeof bag?.photo === "string" && BAG_PHOTO.test(bag.photo)) refs.add(bag.photo);
  }
  for (const g of [rows.gear_items, rows.coffee_filters].flatMap((x) => (Array.isArray(x) ? x : []))) {
    if (typeof g?.photo === "string" && GEAR_PHOTO_PATH.test(g.photo)) refs.add(g.photo);
  }
  for (const brew of brews) {
    let photos: unknown;
    try { photos = JSON.parse(brew?.photos ?? "[]"); } catch { continue; }
    if (!Array.isArray(photos)) continue;
    for (const photo of photos) {
      if (typeof photo === "string" && BREW_PHOTO_PATH.test(photo)) refs.add(photo);
    }
  }
  return refs;
}

export function exportPhotos(rows: PhotoRows): EmbeddedPhoto[] {
  const files: EmbeddedPhoto[] = [];
  let total = 0;
  for (const photo of referencedPhotos(rows)) {
    const file = path.join(UPLOAD_DIR, path.basename(photo));
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!st?.isFile()) continue;
    total += st.size;
    if (st.size > FILE_LIMIT || total > MEDIA_LIMIT) throw new Error("The photos are too large for a JSON export. Copy the whole data volume to keep them.");
    const data = fs.readFileSync(file);
    if (imageKind(data) === path.extname(file).slice(1)) files.push({ photo, data: data.toString("base64") });
  }
  return files;
}

/** Validate first. Restore the files in the database transaction and track files created by this attempt. */
export function photosToRestore(rows: PhotoRows & { photos?: unknown }): { file: string; data: Buffer }[] {
  if (rows.photos === undefined) return [];
  if (!Array.isArray(rows.photos)) throw new Error("Invalid photo list.");
  const refs = referencedPhotos(rows);
  let total = 0;
  return rows.photos.map((entry: EmbeddedPhoto) => {
    if (typeof entry?.photo !== "string" || !refs.delete(entry.photo) || typeof entry.data !== "string" || entry.data.length > Math.ceil(FILE_LIMIT / 3) * 4)
      throw new Error("The export contains an invalid or unlinked photo.");
    const data = Buffer.from(entry.data, "base64");
    total += data.length;
    if (entry.data !== data.toString("base64") || data.length > FILE_LIMIT || total > MEDIA_LIMIT || imageKind(data) !== path.extname(entry.photo).slice(1))
      throw new Error("The export contains invalid photo data.");
    return { file: path.join(UPLOAD_DIR, path.basename(entry.photo)), data };
  });
}

export function restorePhotos(files: ReturnType<typeof photosToRestore>, created: string[]) {
  if (!files.length) return;
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  for (const { file, data } of files) {
    const existing = fs.lstatSync(file, { throwIfNoEntry: false });
    if (existing) {
      if (existing.isFile() && existing.size === data.length && fs.readFileSync(file).equals(data)) continue;
      throw new Error("A photo with the same filename already exists.");
    }
    const fd = fs.openSync(file, "wx");
    created.push(file);
    try { fs.writeFileSync(fd, data); } finally { fs.closeSync(fd); }
  }
}
