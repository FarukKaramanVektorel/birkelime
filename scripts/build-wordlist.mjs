import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeTr, isValidWordForm } from "../server/src/core/normalizeTr.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const RAW = path.join(ROOT, "data", "raw", "terms.json");
const OUT = path.join(ROOT, "data", "words_tr.txt");
const META_OUT = path.join(ROOT, "data", "words_tr.meta.json");
const BLACKLIST_PATH = path.join(ROOT, "data", "blacklist.txt");

const MIN_LEN = 3;
const MAX_LEN = 12;

function loadBlacklist() {
  if (!fs.existsSync(BLACKLIST_PATH)) return new Set();
  const lines = fs.readFileSync(BLACKLIST_PATH, "utf8").split(/\r?\n/);
  const set = new Set();
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    set.add(normalizeTr(t));
  }
  return set;
}

function main() {
  if (!fs.existsSync(RAW)) {
    console.error(`Missing raw source: ${RAW}`);
    console.error("Download it first (see data/README.md).");
    process.exit(1);
  }

  const blacklist = loadBlacklist();
  const raw = JSON.parse(fs.readFileSync(RAW, "utf8"));
  const seen = new Set();
  const words = [];

  const stats = {
    total: raw.length,
    kept: 0,
    rejectedMultiWord: 0,
    rejectedChars: 0,
    rejectedLength: 0,
    rejectedBlacklist: 0,
    rejectedDuplicate: 0,
  };

  for (const entry of raw) {
    const title = typeof entry === "string" ? entry : entry?.title;
    if (typeof title !== "string") continue;

    // Reject multi-word / phrases / abbreviations / punctuated forms.
    if (/[\s()\-'.\/,!?;:"0-9]/.test(title)) {
      stats.rejectedMultiWord++;
      continue;
    }

    const normalized = normalizeTr(title);

    if (!isValidWordForm(normalized, { min: MIN_LEN, max: MAX_LEN })) {
      if (!/^[abcçdefgğhıijklmnoöprsştuüvyz]+$/u.test(normalized)) stats.rejectedChars++;
      else stats.rejectedLength++;
      continue;
    }

    if (blacklist.has(normalized)) {
      stats.rejectedBlacklist++;
      continue;
    }

    if (seen.has(normalized)) {
      stats.rejectedDuplicate++;
      continue;
    }

    seen.add(normalized);
    words.push(normalized);
  }

  words.sort((a, b) => a.localeCompare(b, "tr"));
  stats.kept = words.length;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, words.join("\n") + "\n", "utf8");

  const meta = {
    source: {
      name: "anilyesilkaya/turkce-sozluk (sozluk.online terms export)",
      upstream: "https://github.com/anilyesilkaya/turkce-sozluk",
      upstreamDataOrigin: "https://github.com/ogun/guncel-turkce-sozluk (TDK)",
      rawFile: "data/raw/terms.json (downloaded from https://sozluk.online/assets/terms.json)",
      note: "Respect upstream license/terms. This derived list is filtered for the word game.",
    },
    generatedAt: new Date().toISOString(),
    rules: { minLen: MIN_LEN, maxLen: MAX_LEN, alphabet: "abcçdefgğhıijklmnoöprsştuüvyz" },
    stats,
  };
  fs.writeFileSync(META_OUT, JSON.stringify(meta, null, 2) + "\n", "utf8");

  console.log(`Wrote ${words.length} words to ${path.relative(ROOT, OUT)}`);
  console.log(JSON.stringify(stats, null, 2));
}

main();
