# Online Çok Oyunculu Kelime Oyunu — Geliştirme Planı (Web MVP → Mobil)

Bu doküman, harflerden kelime türetilen klasik TV yarışması kelime turlarından esinlenen, oyuncuların verilen harf havuzundan süre içinde **birden fazla kelime** üretip toplam puan topladığı, **2–4 kişilik online** oyunun web tabanlı MVP (Minimum Viable Product) planını ve ileride mobile geçiş stratejisini içerir.

---

## 1. Oyun Konsepti ve Kurallar

* **Oyuncu Sayısı:** 2–4 kişi (oda koduyla özel oda oluşturma / katılma).
* **Tur Yapısı:** Varsayılan 3 veya 5 tur; her tur 60–90 saniye.
* **Ortak Harf Havuzu:** Her turda sunucu tarafından üretilen 8–9 harf (isteğe bağlı 1 joker). Odadaki tüm oyuncular aynı harfleri görür.
* **Çoklu Kelime Üretimi:**
  * Oyuncu süre bitene kadar havuzdaki harf adetlerini aşmadan istediği kadar kelime gönderir.
  * Aynı turda aynı kelimeyi tekrar göndermek puan kazandırmaz (mükerrer kontrolü).
  * En az 3 harfli kelimeler geçerlidir (ayarlanabilir).
* **Puanlama:**
  * **3 harf:** 3 puan
  * **4 harf:** 5 puan
  * **5 harf:** 8 puan
  * **6 harf:** 13 puan
  * **7+ harf:** 21 puan (veya 7+ sonrası her harf için +5 puan)
  * **Tur Toplamı:** Oyuncunun o turda kabul edilen tüm kelimelerinin puan toplamı.
  * **Oyun Sonu:** Tüm turların toplamında en yüksek puana sahip oyuncu kazanır.

---

## 2. Web MVP Teknoloji ve Mimari Önerisi

İleride mobile (Flutter veya React Native) geçerken **aynı backend ve API'yi** kullanabilmek için istemci ve sunucu katmanlarını tamamen ayırıyoruz.

### A. Sunucu (Backend) — Otorite Katmanı
* **Seçenek 1 (Hızlı Web MVP):** Node.js (TypeScript) + `Socket.IO` (veya `ws`)
* **Seçenek 2 (Kurumsal/Ölçeklenebilir):** ASP.NET Core + `SignalR` veya Spring Boot + WebSocket
* **Sorumluluklar:**
  * Oda yönetimi (2–4 kişi, oda kodu üretimi, hazır durumu).
  * Sunucu saatine dayalı tur zamanlayıcısı (`endsAtUtc`).
  * Sözlük doğrulaması, Türkçe karakter normalizasyonu, harf frekans kontrolü ve puan hesabı (hile önleme).
  * Başlangıçta veritabanı zorunlu değil; aktif odalar bellekte (`In-Memory Map/Dictionary`) tutulabilir.

### B. İstemci (Web Frontend)
* **Teknoloji:** React / Next.js veya Vue (veya sade HTML/CSS/JS) + Tailwind CSS.
* **Ekranlar:**
  1. **Giriş / Lobi:** Oyuncu adı girme, "Oda Oluştur" veya oda kodu ile "Katıl".
  2. **Bekleme Odası:** Katılan oyuncular listesi (2–4), oda kodu kopyalama butonu, "Hazır" ve oda sahibi için "Başlat".
  3. **Oyun Ekranı:** Geri sayım sayacı, ortak harf havuzu (tıklanabilir veya klavye destekli), kelime gönderme kutusu, oyuncunun kendi kabul/red kelime listesi ve anlık toplam puanı.
  4. **Tur Sonu Ekranı:** Tüm oyuncuların ürettiği kelimeler, geçerli/geçersiz durumları ve tur puan tablosu.
  5. **Oyun Sonu (Podyum):** Genel sıralama ve "Tekrar Oyna" butonu.

### C. Gerçek Zamanlı Olaylar (WebSocket / Socket.IO Sözleşmesi)

| Olay Adı | Yön | Açıklama |
| :--- | :--- | :--- |
| `room:create` | İstemci → Sunucu | Yeni oda oluşturur, `roomId` döner. |
| `room:join` | İstemci → Sunucu | Mevcut odaya katılır (maksimum 4 kişi). |
| `room:state` | Sunucu → Oda | Oyuncu listesi, durum (`LOBBY`, `IN_ROUND`, `ROUND_END`, `GAME_END`). |
| `round:start` | Sunucu → Oda | `roundId`, `letters[]`, `jokerCount`, `endsAtUtc`. |
| `word:submit` | İstemci → Sunucu | `{ roundId, word }` gönderir. |
| `word:result` | Sunucu → İstemci | Gönderilen kelimenin kabul/red durumu, sebebi ve puanı. |
| `round:end` | Sunucu → Oda | Her oyuncunun kelime listesi, tur puanı ve güncel genel skor. |

---

## 3. Türkçe Kelime Listesini Nereden Temin Edebilirsin?

Kelime oyununun kalitesi doğrudan sözlüğün temizliğine bağlıdır. Aşağıdaki kaynakları kullanabilirsin:

1. **GitHub Açık Kaynak Türkçe Kelime Listeleri:**
   * GitHub'da `"turkish word list"`, `"türkçe kelime listesi"`, `"turkce-kelime-listesi"` veya `"tdk kelimeler json"` aramalarıyla doğrudan `.txt` / `.json` formatında hazırlanmış listelere ulaşabilirsin.
   * Oyun için **sadece tek kelimeden oluşan**, boşluk, tire, kesme işareti ve özel isim içermeyen listeleri seçmek önemlidir.
2. **Zemberek-NLP Sözlük Dosyaları:**
   * Açık kaynaklı Türkçe doğal dil işleme kütüphanesi olan Zemberek'in kök/sözlük verileri çok güvenilirdir; ancak oyun için çekim ekli halleri ayıklayıp yalnızca **yalın/sözlük biçimindeki** kelimeleri bırakman gerekir.
3. **TDK (Türk Dil Kurumu) Güncel Türkçe Sözlük:**
   * Doğruluk açısından en temel referanstır. Kendi sunucun için ham veri hazırlarken TDK'nın kullanım/telif koşullarını kontrol etmeli; canlı oyun sırasında her kelime için dış API'ye istek atmak yerine, doğrulanmış listeyi **kendi sunucunda bellekte (`Set<string>`)** tutmalısın.
4. **Wiktionary (Vikisözlük) ve Hunspell / LibreOffice Türkçe Sözlükleri:**
   * LibreOffice / Firefox için kullanılan `tr_TR.dic` (Hunspell) sözlük dosyaları açık lisanslıdır ve oyun başlangıcında hızlıca temizlenip kullanılabilecek temiz bir başlangıç noktası sunar.

### Sözlük Hazırlama ve Temizleme Kuralları (Kritik)
Ham kelime listesini projeye almadan önce tek seferlik bir betikle (script) şu filtrelerden geçir:
* **Türkçe Normalizasyon (`normalizeTr`):** `I` → `ı`, `İ` → `i` dönüşümlerini locale kurallarına uygun yap; standart `toLowerCase()` kullanma.
* **Karakter Filtresi:** Yalnızca `[a-zçğıöşü]` aralığındaki karakterlerden oluşan kelimeleri tut.
* **Uzunluk Filtresi:** 3 ile 10–12 harf arasındaki kelimeleri al.
* **Kara Liste (Blacklist):** Küfür, argo, kısaltmalar ve tartışmalı özel isimleri ayrı bir dosyadan okuyarak listeden çıkar.
* **Oyun İçi Arama Hızı:** Temizlenmiş listeyi sunucu açılışında bellekte bir `HashSet` / `Set` içine yükle; bu sayede kelime doğrulama $O(1)$ sürede tamamlanır.

---

## 4. Aşamalı Geliştirme Yol Haritası

### Faz 1: Çekirdek Oyun Mantığı (1–2 Gün)
* [x] Türkçe kelime listesini indir, temizle ve `words_tr.json` / `words_tr.txt` olarak kaydet.
* [x] `normalizeTr(word)` fonksiyonunu yaz.
* [x] Harf havuzu üreticisini yaz (en az belirli sayıda geçerli kelime çıkan sesli/sessiz dengeli havuz).
* [x] Kelime doğrulama (sözlükte var mı? + harf frekansı uygun mu? + daha önce gönderildi mi?) ve puanlama modülünü birim testlerle doğrula.

### Faz 2: Online Oda Sunucusu (2–3 Gün)
* [x] WebSocket / Socket.IO sunucusunu ayağa kaldır.
* [x] 2–4 kişilik oda oluşturma, katılma ve kopma (disconnect) yönetimini ekle.
* [x] Sunucu otoriteli tur sayacı ve tur sonu skor hesaplamasını bağla.

### Faz 3: Web Arayüzü (2–3 Gün)
* [x] Lobi ve bekleme odası ekranlarını tasarla.
* [x] Oyun ekranı (klavye + fare/dokunma ile harf seçimi, Enter ile gönderme).
* [x] Tur sonu karşılaştırma tablosu ve podyum ekranı.

### Faz 4: Mobil Geçiş Hazırlığı (Sonraki Adım)
* [x] Aynı WebSocket sözleşmesini kullanarak **Flutter** veya **React Native** istemcisini geliştir.
* [x] Web ve mobil oyuncuların aynı odada karşılıklı oynayabilmesi için oda kodunu ve protokolü sabit tut.