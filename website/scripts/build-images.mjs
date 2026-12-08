// Resizes source photos for the web and strips all metadata (EXIF, GPS).
// Usage: node scripts/build-images.mjs <source-dir>
import sharp from "sharp";
import { readdir, mkdir } from "node:fs/promises";
import path from "node:path";

const src = process.argv[2];
if (!src) throw new Error("Pass the folder with the original photos");
const out = path.resolve("public/images");
await mkdir(out, { recursive: true });

for (const file of await readdir(src)) {
  if (!/\.(jpe?g|png)$/i.test(file)) continue;
  const name = file.replace(/\.(jpe?g|png)$/i, "");
  const input = sharp(path.join(src, file)).rotate();
  if (/\.png$/i.test(file)) {
    await input.resize({ width: 1600, withoutEnlargement: true }).png({ compressionLevel: 9 }).toFile(path.join(out, `${name}.png`));
  } else {
    await input
      .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82, mozjpeg: true, progressive: true })
      .toFile(path.join(out, `${name}.jpg`));
  }
  const meta = await sharp(path.join(out, `${name}.${/\.png$/i.test(file) ? "png" : "jpg"}`)).metadata();
  console.log(name, meta.width + "x" + meta.height, meta.exif ? "EXIF!" : "clean");
}
