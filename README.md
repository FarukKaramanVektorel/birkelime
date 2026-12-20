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
  words_tr.txt           Temizlenmiş Türkçe kelime listesi (57.000)
  blacklist.txt          Küfür/argo dışlama listesi (sunucu açılışta da uygular)
scripts/
  build-wordlist.mjs     Sözlük temizleme betiği
  smoke-*.mjs            Entegrasyon/smoke testleri
client/                  Web arayüzü (HTML/CSS/JS, Socket.IO)
mobile/                  React Native (Expo) istemci
```

## Kurulum ve çalıştırma

```bash
npm install                 # kök: express, socket.io, socket.io-client
npm run build:wordlist      # gerekirse TDK kök listesini yeniden üret
npm run build:common        # günlük kullanım/ekli halleri yeniden üret
npm test                    # birim testler (46 test)

node server/src/index.mjs   # http://localhost:3000
```

Tarayıcıda `http://localhost:3000` adresini açın.

Test için kısa tur: `ROUND_SECONDS=5 node server/src/index.mjs` (Windows PowerShell: `$env:ROUND_SECONDS='5'; node server/src/index.mjs`). `ROUND_SECONDS` verilirse istemcinin 20–40 sn seçimini ezer ve tüm odalarda bu süre kullanılır.

Diğer ortam değişkenleri: `PORT` (varsayılan 3000), `CORS_ORIGIN` (virgülle ayrılmış izinli web adresleri; varsayılan hepsi).

Küfür/argo kelimeler `data/blacklist.txt` dosyasına eklenir; sunucu açılışta bu listeyi sözlükten çıkarır (`words_tr.txt` yeniden üretilmeden de geçerli).

## Arkadaşlarla internetten oynamak (Cloudflare)

[cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) kurulu olmalı. İki ayrı terminalde:

```bash
npm start          # oyun sunucusu (http://localhost:3000)
npm run tunnel     # geçici https://<rastgele>.trycloudflare.com linki verir
```

Terminalde çıkan `https://…trycloudflare.com` linkini paylaşın. Bu hızlı tünel hesap gerektirmez ama link her açılışta değişir ve bilgisayar kapanınca kapanır. Sabit bir adres için Cloudflare hesabına bağlı bir domain ve `cloudflared tunnel login` ile kalıcı (named) tünel gerekir.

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
- Kelimenin TDK kökü (\"kalem\") ya da günlük kullanımdaki ekli hali (\"kalemi\", \"geldi\", \"istiyorum\") geçerlidir. Tur sonunda kelimelere tıklayınca anlamı aranır.
- Puan: 3→3, 4→5, 5→8, 6→13, 7+→21.

## Bağlantı kopması ve oda ömrü

- `room:create` / `room:join` cevabı gizli bir `token` döner. İstemci bağlantı koptuğunda (veya web sekmesi yenilendiğinde) `room:join { code, token }` ile aynı koltuğa döner; cevapta o anki tur, kendi kelimeleri/puanı, son tur özeti ve oyun sonu bilgisi gelir. Yalnızca isimle başkasının koltuğu alınamaz.
- Lobide kopan oyuncunun yeri 30 sn tutulur; oyunda hiç bağlı insan kalmazsa oda 30 sn sonra kapanır.
- Tur sonunda herkes hazır olmasa da sonraki tur 30 sn sonra otomatik başlar (`room:state.nextRoundAtUtc`).
- Biten odalar 10 dk, hareketsiz odalar 1 saat sonra bellekten silinir.
- Kelime 32 karakterden uzunsa saklanmadan reddedilir; turda en fazla 30 reddedilen deneme kaydedilir; Socket.IO mesaj sınırı 16 KB.

## Olay sözleşmesi

`room:create`, `room:join`, `room:ready`, `room:leave`, `room:state`, `game:start`, `game:start-bots`, `round:start`, `word:submit`, `word:result`, `round:end`, `game:over`.

Kaynak: [`shared/protocol.mjs`](shared/protocol.mjs). Web ve mobil aynı payload’ları kullanır.

## Sözlük kaynağı

`anilyesilkaya/turkce-sozluk` (TDK tabanlı; upstream: `ogun/guncel-turkce-sozluk`). Ham export `data/raw/terms.json` (gitignore’lu); temiz liste `data/words_tr.txt`. Lisans/kullanım koşulları upstream depoya aittir.

## Doğrulama durumu

- Birim testler: 46/46 geçti (benzersiz harf havuzu, oda yönetimi ve web/mobil protokol tutarlılığı testleri dahil).
- Sunucu smoke/entegrasyon: oda oluşturma, katılım, hazır, tur başlatma, gerçek sözlükten kelime gönderimi (+puan), mükerrer reddi, tur sonu skorları doğrulandı.
- Bot entegrasyonu (`scripts/smoke-bots.mjs`): 2 insan varken bot başlatma engeli, tek başına 3 botla 3 tur, botların geçerli kelimelerle puan alması, otomatik hazır olması, podyum ve oda temizliği doğrulandı.
- Web UI tarayıcıda uçtan uca test edildi (lobi → bekleme → oyun → tur sonu → podyum; tek başına “3 Botla Başla” akışı dahil).
- Harf kutucuğu: aynı harfe ikinci tıklama engellendi, silinen harf kutucuğu serbest bırakıldı, havuzdaki adetten fazla kullanım engellendi (web + mobil).
- Çapraz platform: web’de oluşturulan odaya mobilden katılım, hazır, ortak tur, mobil kelime gönderimi ve tur sonu skorları her iki istemcide doğrulandı.
