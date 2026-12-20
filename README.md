# Bir Kelime Bir İşlem — Online Kelime Oyunu

2–4 kişilik, oda kodlu, sunucu otoriteli Türkçe kelime oyunu. Kimse yoksa sahip tek başına **3 bota karşı** oynayabilir. Web MVP + React Native mobil istemci, aynı backend/WebSocket sözleşmesiyle çalışır.

## Yapı

```
plan.md                  Geliştirme planı
shared/
  rules.mjs              Oyun kuralları ve puanlama (client-safe)
  protocol.mjs           WebSocket olay adları ve oda durumları
server/
  src/index.mjs          HTTP + Socket.IO sunucusu
  src/rooms.mjs          Oda/tur/kelime akışı (sunucu otoriteli)
  src/core/              normalize, sözlük, doğrulama, havuz üretimi
  tests/                 Birim testler
data/
  words_tr.txt           Temizlenmiş Türkçe kelime listesi (57.005)
  blacklist.txt          Manuel dışlama listesi
scripts/
  build-wordlist.mjs     Sözlük temizleme betiği
  smoke-*.mjs            Entegrasyon/smoke testleri
client/                  Web arayüzü (HTML/CSS/JS, Socket.IO)
mobile/                  React Native (Expo) istemci
```

## Kurulum ve çalıştırma

```bash
npm install                 # kök: express, socket.io, socket.io-client
npm run build:wordlist      # gerekirse sözlüğü yeniden üret
npm test                    # birim testler (22 test)

node server/src/index.mjs   # http://localhost:3000
```

Tarayıcıda `http://localhost:3000` adresini açın.

Test için kısa tur: `ROUND_SECONDS=5 node server/src/index.mjs` (Windows PowerShell: `$env:ROUND_SECONDS='5'; node server/src/index.mjs`).

## Mobil

```bash
cd mobile
npm install
npm start          # veya npm run web / android / ios
```

Sunucu farklı bir adreste ise: `EXPO_PUBLIC_SERVER_URL=http://192.168.1.10:3000 npm start`. Detay: `mobile/README.md`.

## Kurallar (MVP varsayılanı)

- 2–4 oyuncu, oda kodu ile özel oda.
- **Bot modu:** odada yalnızca sahip varsa “3 Botla Başla” ile 3 bot eklenir (toplam 4 oyuncu). Botlar sunucu tarafında oynar: tur içinde rastgele zamanlarda sözlükten geçerli kelimeler gönderir (2–5 kelime; zorluk sırayla artar), tur sonunda otomatik hazır olur. Botlar yalnızca sahip tek başınayken eklenebilir; başka oyuncu varken bot başlatma reddedilir.
- 3 tur, tur başına **20–40 saniye arası seçilebilir** (varsayılan 30 sn; oda oluşturulurken belirlenir, sunucu `endsAtUtc` ile otorite).
- 8 harf (opsiyonel joker), tüm oyuncular aynı havuzu görür. Havuzdaki harfler **benzersizdir** (aynı harften birden fazla yoktur); harf kutucuğu bir kelimede bir kez kullanılabilir, aynı kutucuğa ikinci kez tıklanmaz.
- En az 3 harf; aynı turda aynı kelime puan getirmez; harf adedi aşılmaz.
- Puan: 3→3, 4→5, 5→8, 6→13, 7+→21.

## Olay sözleşmesi

`room:create`, `room:join`, `room:ready`, `room:leave`, `room:state`, `game:start`, `game:start-bots`, `round:start`, `word:submit`, `word:result`, `round:end`, `game:over`.

Kaynak: [`shared/protocol.mjs`](shared/protocol.mjs). Web ve mobil aynı payload’ları kullanır.

## Sözlük kaynağı

`anilyesilkaya/turkce-sozluk` (TDK tabanlı; upstream: `ogun/guncel-turkce-sozluk`). Ham export `data/raw/terms.json` (gitignore’lu); temiz liste `data/words_tr.txt`. Lisans/kullanım koşulları upstream depoya aittir.

## Doğrulama durumu

- Birim testler: 18/18 geçti (benzersiz harf havuzu testi dahil).
- Sunucu smoke/entegrasyon: oda oluşturma, katılım, hazır, tur başlatma, gerçek sözlükten kelime gönderimi (+puan), mükerrer reddi, tur sonu skorları doğrulandı.
- Bot entegrasyonu (`scripts/smoke-bots.mjs`): 2 insan varken bot başlatma engeli, tek başına 3 botla 3 tur, botların geçerli kelimelerle puan alması, otomatik hazır olması, podyum ve oda temizliği doğrulandı.
- Web UI tarayıcıda uçtan uca test edildi (lobi → bekleme → oyun → tur sonu → podyum; tek başına “3 Botla Başla” akışı dahil).
- Harf kutucuğu: aynı harfe ikinci tıklama engellendi, silinen harf kutucuğu serbest bırakıldı, havuzdaki adetten fazla kullanım engellendi (web + mobil).
- Çapraz platform: web’de oluşturulan odaya mobilden katılım, hazır, ortak tur, mobil kelime gönderimi ve tur sonu skorları her iki istemcide doğrulandı.
