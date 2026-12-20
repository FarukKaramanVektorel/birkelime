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

Lobi → Bekleme odası → Oyun → Tur sonu → Oyun sonu (podyum). Akış ve olaylar web ile birebir aynıdır. Oda oluştururken tur süresi 20–40 saniye arasında seçilir (varsayılan 30 sn); aynı odadaki web ve mobil oyuncular aynı süreyi oynar. Odada tek başınaysan “3 Botla Başla” ile botlara karşı oynayabilirsin.
