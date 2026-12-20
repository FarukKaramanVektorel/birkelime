# data/

- `raw/terms.json` - raw source downloaded from https://sozluk.online/assets/terms.json (anilyesilkaya/turkce-sozluk; upstream origin TDK via ogun/guncel-turkce-sozluk). Keep license/terms in mind.
- `words_tr.txt` - derived, cleaned single-word list used by the game (one word per line, normalized to Turkish lowercase).
- `words_tr.meta.json` - generation metadata/stats.
- `blacklist.txt` - profanity/slur exclusions (applied at build time and again when the server starts; a blacklisted lemma also blocks its inflected forms).
- `words_common.tsv` - everyday word forms and how common they are (`word<TAB>count<TAB>lemma`, lemma `=` = the word itself is a TDK lemma). Built by `node scripts/build-common.mjs` from a real-usage frequency list: a form is kept only if it is a TDK lemma or can be explained as a lemma/verb stem + Turkish suffix. This lets players use inflected forms ("kalemi", "geldi") and lets bots/pool checks prefer everyday words.
  - Frequency source: [hermitdave/FrequencyWords](https://github.com/hermitdave/FrequencyWords) `content/2018/tr/tr_50k.txt`, derived from OpenSubtitles 2018. Code MIT; data licensed [CC-BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). `words_common.tsv` is a derivative of that data and is shared under the same license.
  - `raw/tr_50k.txt` is downloaded automatically by the script (gitignored).

Regenerate the cleaned list:

```bash
node scripts/build-wordlist.mjs
```
