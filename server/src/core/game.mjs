import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDictionaryFromFile } from "./core/dictionary.mjs";
import { generateSolvablePool } from "./core/pool.mjs";
import { DEFAULT_RULES } from "../shared/rules.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const WORDS_PATH = path.join(ROOT, "data", "words_tr.txt");

export function loadDefaultDictionary() {
  return loadDictionaryFromFile(fs, WORDS_PATH);
}

export function createRound({ roundId, rules = DEFAULT_RULES, dictionary }) {
  const { letters, jokerCount } = generateSolvablePool({
    size: rules.poolSize,
    jokerCount: rules.jokerCount,
    dictionary,
    minWordLength: rules.minWordLength,
    minSolvable: 5,
  });
  const now = Date.now();
  const endsAtUtc = new Date(now + rules.roundSeconds * 1000).toISOString();
  return {
    roundId,
    letters,
    jokerCount,
    startedAtUtc: new Date(now).toISOString(),
    endsAtUtc,
    usedByPlayer: new Map(), // playerId -> Set(words)
    scoresByPlayer: new Map(), // playerId -> number
  };
}
