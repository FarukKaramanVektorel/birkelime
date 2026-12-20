# Lafzen — Türkçe Kelime Oyunu

8 harf (2 sesli + 6 sessiz) + 1 joker, sayılı saniye. Dört yol:

- **Günün Bulmacası:** herkese aynı harfler, günde tek hak, 90 sn. Sonunda puan, sıralama, kaçırılan kelimeler ve paylaşılabilir sonuç (emoji kareler). Seri (🔥) tutulur.
- **⚔️ Meydan okuma:** yeni harflerle 90 sn oyna, linki (`/m/KOD`) ya da 6 haneli kodu arkadaşlarına gönder; aynı harflerle seni geçmeye çalışırlar. Her meydan okumanın kendi sıralaması var, 14 gün saklanır.
- **⚡ Hızlı Oyun:** rakip aranır; 8 sn içinde kimse gelmezse masa botlarla tamamlanır, 3 sn geri sayımla başlar.
- **Özel oda:** 2–4 kişi oda koduyla; sahip tek başınaysa 3 botla oynayabilir.

Web istemcisi telefona uygulama gibi kurulabilir (PWA). React Native mobil istemci aynı backend/WebSocket sözleşmesini kullanır.

## Yapı

```
plan.md                  Geliştirme planı
shared/
  rules.mjs              Oyun kuralları ve puanlama (client-safe)
  protocol.mjs           WebSocket olay adları ve oda durumları
server/
  src/index.mjs          HTTP + Socket.IO sunucusu
  src/rooms.mjs          Oda/tur/kelime akışı, hızlı oyun kuyruğu, botlar
  src/daily.mjs          Günün bulmacası (tohumlu havuz, skor, sıralama; var/daily.json)
  src/core/              normalize, sözlük + ekli haller, isim filtresi, havuz üretimi
  tests/                 Birim testler
data/
  words_tr.txt           Temizlenmiş Türkçe kelime listesi (57.000)
  words_common.tsv       Günlük kullanımdaki kelimeler ve ekli halleri (sıklık + kök)
  blacklist.txt          Küfür/argo dışlama listesi (sunucu açılışta da uygular)
scripts/
  build-wordlist.mjs     Sözlük temizleme betiği
  build-common.mjs       Sıklık listesinden words_common.tsv üretir
  smoke-*.mjs            Entegrasyon/smoke testleri
client/                  Web arayüzü (ES modülleri, Socket.IO, PWA: manifest + sw.js)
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

Diğer ortam değişkenleri: `PORT` (varsayılan 3000), `CORS_ORIGIN` (virgülle ayrılmış izinli web adresleri; varsayılan hepsi), `DAILY_SALT` (günlük bulmaca tohumu; yayında gizli bir değer verin, yoksa harfler önceden hesaplanabilir), `DAILY_STORE` (günlük sonuçların dosyası; varsayılan `var/daily.json`), `CHALLENGE_STORE` (meydan okumaların dosyası; varsayılan `var/challenges.json`). `NODE_ENV=production` iken `DAILY_SALT` verilmezse sunucu uyarı yazar.

Küfür/argo kelimeler `data/blacklist.txt` dosyasına eklenir; sunucu açılışta bu listeyi sözlükten çıkarır (`words_tr.txt` yeniden üretilmeden de geçerli).

## Yayına alma (Docker)

```bash
docker build -t lafzen .
docker run -d -p 3000:3000 -e DAILY_SALT=<uzun-rastgele-gizli-değer> -v lafzen-data:/app/var lafzen
```

İmaj yalnızca sunucuyu, web istemcisini ve temiz sözlük dosyalarını içerir. Günlük sonuçlar ve meydan okumalar `/app/var` içine yazılır; yeniden kurulumda kaybolmaması için volume bağlayın. Sunucu tek süreçtir ve odaları bellekte tutar: birden fazla kopya (replica) çalıştırmayın. Önüne HTTPS veren bir ters vekil (Cloudflare, Caddy, nginx…) koyun; WebSocket geçişine izin verilmeli.

Gizlilik sayfası `/gizlilik.html` adresindedir (mağazalar bir gizlilik politikası adresi ister). **Yayından önce** içindeki iletişim adresini doldurun ve metni kendi durumunuza göre gözden geçirin.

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

- Özel oda: 2–4 oyuncu, oda kodu ile. Hızlı oyun: kuyruk, 8 sn sonra botlarla 4 kişiye tamamlanır.
- **Bot modu:** odada yalnızca sahip varsa “3 Botla Başla” ile 3 bot eklenir (toplam 4 oyuncu). Botlar sunucu tarafında oynar: tur içinde rastgele zamanlarda sözlükten geçerli kelimeler gönderir (2–5 kelime; zorluk sırayla artar), tur sonunda otomatik hazır olur. Botlar en yaygın kelimelerden oynar (5–6 harfe kadar), insanı ezmez. Botlar yalnızca sahip tek başınayken eklenebilir; başka oyuncu varken bot başlatma reddedilir.
- 3 tur, tur başına **20–40 saniye arası seçilebilir** (varsayılan 30 sn; oda oluşturulurken belirlenir, sunucu `endsAtUtc` ile otorite).
- 8 harf: **2 sesli + 6 sessiz + 1 ★ joker** (joker kelime başına bir kez istenen harfin yerine geçer). Havuz, yeterince yaygın kelime (ve 5+ harfli kelime) çıkacak şekilde seçilir; tüm oyuncular aynı havuzu görür. Havuzdaki harfler **benzersizdir** (aynı harften birden fazla yoktur); harf kutucuğu bir kelimede bir kez kullanılabilir, aynı kutucuğa ikinci kez tıklanmaz.
- En az 3 harf; aynı turda aynı kelime puan getirmez; harf adedi aşılmaz.
- Kelimenin TDK kökü (“kalem”) ya da günlük kullanımdaki ekli hali (“kalemi”, “geldi”, “istiyorum”) geçerlidir. Tur sonunda kelimelere tıklayınca anlamı aranır.
- Puan: 3→3, 4→5, 5→8, 6→13, 7+→21.

## Bağlantı kopması ve oda ömrü

- `room:create` / `room:join` cevabı gizli bir `token` döner. İstemci bağlantı koptuğunda (veya web sekmesi yenilendiğinde) `room:join { code, token }` ile aynı koltuğa döner; cevapta o anki tur, kendi kelimeleri/puanı, son tur özeti ve oyun sonu bilgisi gelir. Yalnızca isimle başkasının koltuğu alınamaz.
- Lobide kopan oyuncunun yeri 30 sn tutulur; oyunda hiç bağlı insan kalmazsa oda 30 sn sonra kapanır.
- Tur sonunda bağlı herkes hazır olunca sonraki tur hemen başlar; olmasa da 30 sn sonra otomatik başlar (`room:state.nextRoundAtUtc`).
- Biten odalar 10 dk, hareketsiz odalar 1 saat sonra bellekten silinir.
- Kelime 32 karakterden uzunsa saklanmadan reddedilir; turda en fazla 30 reddedilen deneme kaydedilir; Socket.IO mesaj sınırı 16 KB.

## Olay sözleşmesi

`room:create`, `room:join`, `room:ready`, `room:leave`, `room:state`, `game:start`, `game:start-bots`, `round:start`, `word:submit`, `word:result`, `round:end`, `game:over`, `quick:join`, `quick:leave`, `quick:matched`.

Günün bulmacası HTTP ile: `GET /api/daily?device=`, `POST /api/daily/check`, `POST /api/daily/submit`, `GET /api/daily/leaderboard`. Puan sunucuda yeniden hesaplanır; cihaz başına ilk gönderim sayılır.

Meydan okuma HTTP ile: `POST /api/challenge` (yeni harfler; cihaz başına saatte 10), `GET /api/challenge/:id?device=`, `POST /api/challenge/:id/check`, `POST /api/challenge/:id/submit`. Kod büyük/küçük harf duyarsızdır.

Kaynak: [`shared/protocol.mjs`](shared/protocol.mjs). Web ve mobil aynı payload’ları kullanır.

## Sözlük kaynağı

`anilyesilkaya/turkce-sozluk` (TDK tabanlı; upstream: `ogun/guncel-turkce-sozluk`). Ham export `data/raw/terms.json` (gitignore’lu); temiz liste `data/words_tr.txt`. Lisans/kullanım koşulları upstream depoya aittir.

Ekli haller ve yaygınlık: `hermitdave/FrequencyWords` (OpenSubtitles 2018, CC-BY-SA 4.0) sıklık listesinden `scripts/build-common.mjs` ile türetilir; ayrıntı `data/README.md`.

## Doğrulama durumu

- Birim testler: 77/77 geçti (havuz, sözlük/ekli haller, oda yönetimi, yeniden bağlanma, hızlı oyun kuyruğu, günün bulmacası, meydan okuma, web/mobil protokol tutarlılığı).
- Meydan okuma tarayıcıda: web’de oluştur → oyna → sonuç ve sıralama; başka cihaz kimliğiyle linkten katılım (“… sana meydan okudu!”, hedef puan); mobil (Expo web) koddan katılım → oyna → rakiple karşılaştırma ve ortak sıralama.
- Web arayüzü tarayıcıda: günün bulmacası (oyna → sonuç, seri, kaçırılan kelimeler, sıralama), hızlı oyun (arama → botlarla masa → geri sayım → tur → podyum → “Yeni Hızlı Oyun”), PWA (manifest, ikonlar, service worker).
- Sunucu smoke/entegrasyon: oda oluşturma, katılım, hazır, tur başlatma, gerçek sözlükten kelime gönderimi (+puan), mükerrer reddi, tur sonu skorları doğrulandı.
- Bot entegrasyonu (`scripts/smoke-bots.mjs`): 2 insan varken bot başlatma engeli, tek başına 3 botla 3 tur, botların geçerli kelimelerle puan alması, otomatik hazır olması, podyum ve oda temizliği doğrulandı.
- Web UI tarayıcıda uçtan uca test edildi (lobi → bekleme → oyun → tur sonu → podyum; tek başına “3 Botla Başla” akışı dahil).
- Harf kutucuğu: aynı harfe ikinci tıklama engellendi, silinen harf kutucuğu serbest bırakıldı, havuzdaki adetten fazla kullanım engellendi (web + mobil).
- Çapraz platform: web’de oluşturulan odaya mobilden katılım, hazır, ortak tur, mobil kelime gönderimi ve tur sonu skorları her iki istemcide doğrulandı.
