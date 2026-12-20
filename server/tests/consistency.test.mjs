import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EVENTS } from "../../shared/protocol.mjs";
import { REJECT_REASONS, loadBlacklistFromText, applyBlacklist } from "../src/core/dictionary.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// The mobile app cannot import ../shared (Metro bundles only its own folder), so it keeps a
// copy. This test fails as soon as the copy drifts from the shared contract.
function objectLiteral(src, name) {
  const m = src.match(new RegExp(`${name}\\s*=\\s*\\{([\\s\\S]*?)\\n\\};`));
  assert.ok(m, `${name} not found`);
  return Object.fromEntries([...m[1].matchAll(/^\s*([A-ZĞÜŞİÖÇ_]+):\s*"([^"]*)"/gmu)].map((x) => [x[1], x[2]]));
}

test("mobile EVENTS copy matches shared/protocol.mjs", () => {
  assert.deepEqual(objectLiteral(read("mobile/src/protocol.js"), "EVENTS"), { ...EVENTS });
});

test("both clients translate every reject reason", () => {
  for (const file of ["client/ui.js", "mobile/src/protocol.js"]) {
    const src = read(file);
    for (const reason of [...Object.values(REJECT_REASONS), "RATE_LIMIT"]) {
      assert.match(src, new RegExp(`\\b${reason}:`), `${file} lacks ${reason}`);
    }
  }
});

test("both clients translate every server error code", () => {
  const serverSrc = read("server/src/rooms.mjs") + read("server/src/index.mjs") + read("server/src/daily.mjs") + read("server/src/challenge.mjs");
  const codes = new Set([...serverSrc.matchAll(/error: "([A-Z_]+)"/g)].map((m) => m[1]));
  assert.ok(codes.size > 5);
  for (const file of ["client/ui.js", "mobile/src/protocol.js"]) {
    const texts = objectLiteral(read(file), "ERROR_TEXTS");
    for (const code of codes) assert.ok(texts[code], `${file} lacks ${code}`);
  }
});

test("blacklist parsing ignores comments and normalizes", () => {
  const bl = loadBlacklistFromText("\uFEFF# yorum\r\n\r\nKAHPE\r\n  piç  \n");
  assert.deepEqual([...bl].sort(), ["kahpe", "piç"]);
  const dict = new Set(["kahpe", "piç", "kalem"]);
  assert.equal(applyBlacklist(dict, bl), 2);
  assert.deepEqual([...dict], ["kalem"]);
});
