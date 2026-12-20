# Mobil İstemci (React Native / Expo)

Web istemcisiyle **aynı backend ve WebSocket sözleşmesini** (`shared/protocol.mjs`) kullanır. Web ve mobil oyuncular aynı odada karşılıklı oynayabilir; oda kodu ve protokol sabittir.

## Çalıştırma

Sunucuyu kök dizinde başlatın:

```bash
node server/src/index.mjs
```

Ardından mobil istemciyi:

```bash
cd mobile
npm start          # Expo Metro
npm run android    # Android
npm run ios        # iOS (macOS gerekir)
npm run web        # Tarayıcıda RN sürümü (hızlı test)
```

## Sunucu adresi

Farklı bir sunucu (örneğin LAN IP veya farklı port):

```bash
EXPO_PUBLIC_SERVER_URL=http://192.168.1.10:3000 npm start
```

Varsayılan sunucu adresi iOS/web için `http://localhost:3000`, Android emülatörü için `http://10.0.2.2:3000`. Gerçek cihazda bilgisayarın yerel ağ adresini verin. Yayın (release) Android sürümü düz `http://` bağlantısına izin vermez; yayında sunucuyu `https://` arkasına alın.

Gerçek cihazda `localhost` cihazı işaret eder; bilgisayarınızın LAN IP’sini kullanın. Sunucu `0.0.0.0` üzerinde dinlemelidir (varsayılan HTTP sunucusu tüm arayüzlere açıktır).

## Ekran akışı

Ana sayfa web ile aynıdır:

- **Günün Bulmacası:** tanıtım → 90 sn oyun → sonuç (puan, sıra, seri, kaçırılan kelimeler, sıralama, “Sonucu paylaş” ile telefonun paylaşım menüsü). Uygulama oyun ortasında kapanırsa kaldığı yerden devam eder, süre dolmuşsa sonucu gönderir.
- **⚡ Hızlı Oyun:** rakip aranır; 8 sn içinde kimse gelmezse botlarla 4 kişiye tamamlanır, 3 sn geri sayımla başlar. Oyun sonunda “Yeni Hızlı Oyun”.
- **Özel oda:** Bekleme odası → Oyun → Tur sonu → Oyun sonu (podyum). Tur süresi 20–40 sn; odada tek başınaysan “3 Botla Başla”.

İstatistikler, seri, cihaz kimliği ve son kullanılan ad cihazda saklanır (`@react-native-async-storage/async-storage`, Expo Go’da hazır gelir). Tur sonunda ve sonuç ekranında kelimeye dokununca anlamı aranır.

## Dosyalar

```
src/App.js        Socket bağlantısı, ana sayfa, hızlı oyun, oda/tur/oyun sonu ekranları
src/Daily.js      Günün bulmacası ve meydan okuma (kartlar + ekranlar)
src/WordBoard.js  Harf kutucukları, ★ joker seçici, kelime alanı (iki modda ortak)
src/storage.js    İstatistik, seri, cihaz kimliği (web istemcisindeki stats.js ile aynı biçim)
src/api.js        Günlük bulmaca HTTP çağrıları
src/theme.js      Renkler ve ortak bileşenler
src/protocol.js   Olay adları ve hata metinleri (shared/protocol.mjs ile tutarlılığı test edilir)
```
