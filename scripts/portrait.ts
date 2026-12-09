/**
 * One-off: turn a photo into ASCII art for the profile card.
 *
 * Usage: bun scripts/portrait.ts <image> [--cols 46] [--rows 28] [--white 0.62] [--black 0.1]
 *
 * Writes profile-card/portrait.txt. Dark pixels become dense characters ("ink"),
 * so the background of a light photo turns into empty space.
 */
import sharp from "sharp";
import { parseArgs } from "node:util";

const RAMP = " .:-=+*#%@"; // light → dark

// The card draws characters 0.6em wide on a 1.25em line height.
const CHAR_ASPECT = 0.6 / 1.25;

const { values, positionals } = parseArgs({
  args: Bun.argv.slice(2),
  allowPositionals: true,
  options: {
    cols: { type: "string", default: "46" },
    rows: { type: "string", default: "28" },
    // Levels: luminance at or above `white` becomes a space, at or below `black` the densest character.
    white: { type: "string", default: "0.62" },
    black: { type: "string", default: "0.1" },
  },
});

const input = positionals[0];
if (!input) {
  console.error("Usage: bun scripts/portrait.ts <image> [--cols 46] [--rows 28]");
  process.exit(1);
}

const cols = Number(values.cols);
const rows = Number(values.rows);
const white = Number(values.white);
const black = Number(values.black);

// First crop the photo to the shape the text block will have on screen...
const cropWidth = 1000;
const cropHeight = Math.round((cropWidth * rows) / (cols * CHAR_ASPECT));
const cropped = await sharp(input)
  .resize(cropWidth, cropHeight, { fit: "cover", position: "top" })
  .toBuffer();

// ...then squash it to one pixel per character.
const { data, info } = await sharp(cropped)
  .greyscale()
  .normalise()
  .resize(cols, rows, { fit: "fill" })
  .raw()
  .toBuffer({ resolveWithObject: true });

const lines: string[] = [];
for (let y = 0; y < info.height; y++) {
  let line = "";
  for (let x = 0; x < info.width; x++) {
    const luminance = data[(y * info.width + x) * info.channels] / 255;
    const level = Math.min(1, Math.max(0, (luminance - black) / (white - black)));
    line += RAMP[Math.round((1 - level) * (RAMP.length - 1))];
  }
  lines.push(line);
}

const output = lines.join("\n") + "\n";
await Bun.write(new URL("../profile-card/portrait.txt", import.meta.url), output);
console.log(output);
