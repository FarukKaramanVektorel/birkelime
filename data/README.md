# data/

- `raw/terms.json` - raw source downloaded from https://sozluk.online/assets/terms.json (anilyesilkaya/turkce-sozluk; upstream origin TDK via ogun/guncel-turkce-sozluk). Keep license/terms in mind.
- `words_tr.txt` - derived, cleaned single-word list used by the game (one word per line, normalized to Turkish lowercase).
- `words_tr.meta.json` - generation metadata/stats.
- `blacklist.txt` - optional manual exclusions.

Regenerate the cleaned list:

```bash
node scripts/build-wordlist.mjs
```
