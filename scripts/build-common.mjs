// Builds data/words_common.tsv: everyday Turkish word forms the game accepts in addition to
// the TDK lemma list (data/words_tr.txt), plus how common each word is.
//
// Why: the TDK list only has dictionary forms ("kalem", "gelmek"). Players naturally type
// inflected forms ("kalemi", "geldi", "istiyorum"). We take a real-usage frequency list and
// accept a form only if it can be explained as  <TDK lemma or verb stem> + <Turkish suffix>
// (vowel harmony, buffer letters, consonant softening, vowel drop, -yor narrowing).
// Real usage keeps out made-up strings; the morphology check keeps out names and foreign words.
//
// Source: hermitdave/FrequencyWords, content/2018/tr/tr_50k.txt (OpenSubtitles 2018).
// Code MIT; word list data CC-BY-SA 4.0 — see data/README.md for attribution.
//
// Output columns: word \t count \t lemma   (lemma "=" means the word is itself a TDK lemma)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeTr } from "../server/src/core/normalizeTr.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RAW_DIR = path.join(ROOT, "data", "raw");
const FREQ_PATH = path.join(RAW_DIR, "tr_50k.txt");
const FREQ_URL = "https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/tr/tr_50k.txt";
const LEMMAS_PATH = path.join(ROOT, "data", "words_tr.txt");
const BLACKLIST_PATH = path.join(ROOT, "data", "blacklist.txt");
const OUT = path.join(ROOT, "data", "words_common.tsv");

const MIN_LEN = 3;
const MAX_LEN = 12;
const VALID = /^[abcçdefgğhıijklmnoöprsştuüvyz]+$/u;
const VOW = new Set([..."aeıioöuü"]);
const FRONT = new Set([..."eiöü"]);
const BACK = new Set([..."aıou"]);
const SOFT = { p: "b", ç: "c", t: "d", k: "ğ" };
// Very common 1–2 letter roots (the lemma list starts at 3 letters).
const SHORT_NOUNS = ["ev", "iş", "su", "ad", "ağ", "ak", "al", "at", "az", "el", "en", "er", "et", "ip", "iz", "od", "ok", "on", "ot", "öç", "ön", "öz", "uç", "us", "üç", "üs", "ay", "ya", "bu", "şu", "o", "ben", "sen", "biz", "siz", "ne", "kim"];
const SHORT_VERBS = { de: "demek", ye: "yemek", ol: "olmak", al: "almak", at: "atmak", aç: "açmak", ak: "akmak", as: "asmak", in: "inmek", iç: "içmek", it: "itmek", öl: "ölmek", ör: "örmek", öv: "övmek", uç: "uçmak", up: "upmak", et: "etmek", git: "gitmek", ver: "vermek", gel: "gelmek" };

async function loadFreq() {
  if (!fs.existsSync(FREQ_PATH)) {
    fs.mkdirSync(RAW_DIR, { recursive: true });
    console.log(`Downloading ${FREQ_URL}`);
    const res = await fetch(FREQ_URL);
    if (!res.ok) throw new Error(`download failed: ${res.status}`);
    fs.writeFileSync(FREQ_PATH, await res.text());
  }
  return fs
    .readFileSync(FREQ_PATH, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/))
    .filter((x) => x.length === 2)
    .map(([w, c]) => [normalizeTr(w), Number(c)])
    .filter(([w, c]) => VALID.test(w) && w.length >= MIN_LEN && w.length <= MAX_LEN && c > 0)
    .reduce((acc, [w, c]) => acc.set(w, (acc.get(w) || 0) + c), new Map()); // "İyi" and "iyi" merge
}

function loadBlacklist() {
  if (!fs.existsSync(BLACKLIST_PATH)) return new Set();
  return new Set(
    fs.readFileSync(BLACKLIST_PATH, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map(normalizeTr)
  );
}

const lastVowel = (s) => [...s].reverse().find((c) => VOW.has(c));

/** stem -> { lemma, verb, soft, narrowYor, dropped } */
function buildStems(lemmas) {
  const stems = new Map();
  const add = (s, lemma, extra = {}) => {
    if (s && !stems.has(s)) stems.set(s, { lemma, verb: false, ...extra });
  };
  const addVerb = (st, lemma) => {
    add(st, lemma, { verb: true });
    if (SOFT[st.at(-1)]) add(st.slice(0, -1) + SOFT[st.at(-1)], lemma, { verb: true, soft: true });
    const lv = st.at(-1);
    if (lv === "a" || lv === "e") {
      // -yor narrows a final a/e: iste-yor -> istiyor, söyle-yor -> söylüyor, ara-yor -> arıyor
      const prev = lastVowel(st.slice(0, -1)) || lv;
      const rounded = "ouöü".includes(prev);
      const n = lv === "a" ? (rounded ? "u" : "ı") : rounded ? "ü" : "i";
      add(st.slice(0, -1) + n, lemma, { verb: true, narrowYor: true });
    }
  };
  for (const l of lemmas) {
    add(l, l);
    const last = l.at(-1);
    if (SOFT[last]) add(l.slice(0, -1) + SOFT[last], l, { soft: true }); // kitap -> kitab-ı
    if (l.endsWith("nk")) add(l.slice(0, -1) + "g", l, { soft: true }); // renk -> reng-i
    // vowel drop before a vowel suffix: oğul -> oğl-u, vakit -> vakt-i, isim -> ism-i
    const m = l.match(/^(.*[^aeıioöuü])([ıiuü])([^aeıioöuü])$/u);
    if (m && l.length >= 4 && [...m[1]].some((c) => VOW.has(c))) add(m[1] + m[3], l, { dropped: true });
    if (/m[ae]k$/.test(l) && l.length >= 5) addVerb(l.slice(0, -3), l);
  }
  for (const s of SHORT_NOUNS) add(s, s);
  for (const [s, l] of Object.entries(SHORT_VERBS)) addVerb(s, l);
  return stems;
}

// Suffix may start like a Turkish suffix (plural, case, possessive, tense, copula, derivation).
const SUF_START = /^(l[ae]r|[ıiuü]|[ae]|[dt][aeıiuü]|y[aeıiuüo]|y[dmsl]|n[ıiuüae]|m[aeıiuü]|s[ıiuü]|s[ae]|ş|[cç][aeıiuü]|l[ıiuüae]|k[ae]n|ki|r|z|p|n|m|k|yor)/u;
// After a consonant, y/n/s buffers are not Turkish — except these real suffixes.
const AFTER_CONSONANT_S = /^(s[ıiuü]z|s[ıiuü]n|s[ae])/u;

function harmonyOk(stem, suf) {
  const lv = lastVowel(stem);
  if (!lv) return true;
  const front = FRONT.has(lv);
  // -yor, -ken, -ki are invariant; check the part before them only
  const core = suf.replace(/yor.*$/u, "").replace(/(ken|ki)$/u, "");
  for (const c of core) if (VOW.has(c) && (front ? BACK.has(c) : FRONT.has(c))) return false;
  return true;
}

function explain(word, stems) {
  for (let i = word.length - 1; i >= 1; i--) {
    const st = word.slice(0, i);
    const suf = word.slice(i);
    const info = stems.get(st);
    if (!info || suf.length > 9) continue;
    if (suf.endsWith("y")) continue; // Turkish suffixes never end in y (johnny, kinney, bobby)
    if (info.narrowYor && !suf.startsWith("yor")) continue;
    if ((info.soft || info.dropped) && !VOW.has(suf[0])) continue;
    if (!SUF_START.test(suf)) continue;
    // passive -(I)l- and verbal noun -(I)ş- attach to verb stems only (yap-ılan, gel-iş); rom-ulan is not Turkish
    if (!info.verb && /^[ıiuü][lş]/u.test(suf)) continue;
    const stemEndsVowel = VOW.has(st.at(-1));
    if (!stemEndsVowel && /^[yn]/u.test(suf)) continue;
    if (!stemEndsVowel && suf[0] === "s" && !AFTER_CONSONANT_S.test(suf)) continue;
    if (!harmonyOk(st, suf)) continue;
    return info.lemma;
  }
  return null;
}

async function main() {
  const lemmas = new Set(fs.readFileSync(LEMMAS_PATH, "utf8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  const blacklist = loadBlacklist();
  const freq = await loadFreq();
  const stems = buildStems(lemmas);

  const rows = [];
  const stats = { freqWords: freq.size, lemmas: 0, forms: 0, imperatives: 0, rejected: 0, blacklisted: 0 };
  for (const [w, c] of freq) {
    if (lemmas.has(w)) {
      if (blacklist.has(w)) { stats.blacklisted++; continue; }
      rows.push([w, c, "="]);
      stats.lemmas++;
      continue;
    }
    const st = stems.get(w);
    let lemma = null;
    if (st?.verb && !st.narrowYor && !st.soft) {
      lemma = st.lemma; // bare verb stem = imperative: bak, gel, söyle
      stats.imperatives++;
    } else {
      lemma = explain(w, stems);
    }
    if (!lemma) { stats.rejected++; continue; }
    if (blacklist.has(lemma) || blacklist.has(w)) { stats.blacklisted++; continue; }
    rows.push([w, c, lemma]);
    stats.forms++;
  }
  rows.sort((a, b) => b[1] - a[1]);
  fs.writeFileSync(OUT, rows.map((r) => r.join("\t")).join("\n") + "\n", "utf8");
  console.log(`Wrote ${rows.length} rows to ${path.relative(ROOT, OUT)}`);
  console.log(stats);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
