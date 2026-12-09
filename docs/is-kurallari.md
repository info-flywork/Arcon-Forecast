# Onaylanan iş kuralları (Yelda / operasyon)

## İşleyiş (asıl senaryo)

1. **Yıllık üretim:** Karşı taraf / operasyon girdileri verir → modül **yıllık forecast** hesaplar (Excel + ekran).
2. **Aylık sell-out:** Her ay **SELL OUT dosyası** yüklenir (`/api/jobs/:id/sellout`) → seçilen ayın **Actual (forecast yılı)** kolonuna yazılır; Excel yenilenir.
3. **Kontrol:** Ekranda / Excel’de forecast vs gerçekleşen bakılır (“doğru mu?”).
4. **Düzeltme:** Gerekirse kullanıcı **sonraki ayların forecast’ini** günceller; Excel yenilenir.
5. Döngü ay ay devam eder (yıl boyunca).

> Özet: Bir kez yıllık forecast → her ay SO yükle → bak → gerekirse forecast güncelle.  
> Not: Dosyadaki yıl forecast yılıyla uyuşmazsa (ör. örnek 2026 SO), aynı **ay sırası** satırları hedef aya yazılır.  
> Job kalıcılığı: oturumlar `data/jobs/{jobId}.json` dosyasında saklanır (restart sonrası ayakta, TTL 14 gün).

---

- **ABC bazı:** **ADET** bazlı (ciro değil — operasyon onayı). Kümülatif adet %80 = A, %95 = B, kalan C.
- **ABC kapsamı:** **bayi bazlı** — her bayi kendi satışına göre ayrı sıralanır; aynı SKU bir bayide A, başka bayide C olabilir.
  - Satış kaynağı: ana bayiler sahadaki sell-out (SO) adedi; SO verisi olmayan (ör. **DİĞER**) sell-in (SI) adedi.
  - **TOTAL / overall**: tüm bayilerin seçili kaynaklarından ürün adedi toplamıyla hesaplanır (`product.abc`).
- **Pareto (ABC) yenileme:** **6 ayda bir** (toplantıdaki “3 ay” değil — onay: **6 ay**).
  - Snapshot: `data/pareto/{MARKA}.json` — `abcByBayi` (bayi → ref→A/B/C) + `abcOverall`, marka + hesap ayı.
  - 6 ay dolmadan üretim → kilitli ABC uygulanır; yeni SKU’lar `C`
  - Erken yenileme: formda **ABC’yi şimdi yenile** / `forceAbcRefresh`
  - Özet: `abc.source` = `cached|recomputed|forced|initial`, `basis='adet'`, `scope='bayi'`, `computedAt`, `nextDue`
- **Lansman:**
  - İlk giriş adedi **sabit değil** — marka/ürün bazlı gelir, değişebilir (dosya / giriş).
  - Dağıtım: adedin **%80**’i bayilere, **%20 depoda** kalır (ör. 90 → 72 dağıt / 18 depo).
  - Bayi payı: ilgili bayinin **nokta sayısı × raf min**. Raf min’i genelde **yurt dışı** belirler (“her mağazaya en az 3 veya 4”).
  - **Lansman tarihi** değişebilir (nadiren); **adet değişmez** (risk/komite kilidi).
  - Katalogda `DURUM=L` (yeşil) = lansman satırı; SO/SI forecast şablonda 0, adet **LANSMAN** sheet’te.
  - Stok: lansman ürünü genelde **lansman tarihinden ~1 ay önce** depoya girer; daha erken stoğunda yoksa **normal** (`missingStock` uyarısı beklenen olabilir).
- **BOYNER:** markaya göre opsiyonel (Sisley, LP’te yok). `includeBoyner` ile açılır.
- **Index YTD:** çalışma ayına göre bir önceki aya kadar büyür (Kasım → Ocak–Ekim; Aralık → Ocak–Kasım).
- **Sipariş ufku:** her zaman **3 aylık** tahmin.
- **SİPARİŞ sağ bölge (ay bazlı SO/SI):** ürün bazında aylık SO (INDEX DATA) ve SI (INDEX DATA SI), **tüm bayiler toplamı**, 2025 + 2026 yılları otomatik doldurulur (`buildSiparisSalesHistory` → `fillSiparis`). Toplam kolonları başlık metninden bulunur: `KU/LI` (2025 SO/SI), `NK/NY` (2026 SO/SI).
- **Karşılama (Gelen/Giden/%):** gerçekleşen **sevkiyat aktüeli** — yıl içinde ay ay dolar (aylık SO/aktüel yükleme akışı), forecast motoru bunu üretmez; şablonda kolonlar hazır, aktüel gelene kadar boş kalır.
- **SİP. ÖZET (POSM):** detay tablo `Sektör1=POSM|SALEABLE` ayrımıyla yazılır; sağ özet aylık Euro toplamı (`faturaAy`). Mükerrer başlık satırları parser'da elenir.
- **Forecast Index (P) — bayi bazlı:** her bayi kendi index’ini girer (SKU × bayi); arayüzde `(bayi, ref)` bazında, `applyEdits` `edits.indexes[{bayi,ref,index}]` ile uygulanır. `TOTAL` → tüm bayilere aynı. **DİĞER’de** index → SI forecast doğrudan `SI_actual × index/100` (SO’dan türetmez). Index boşsa forecast 0.
- **Zam:** genelde tüm markalarda 2 zam; ay/% **tahmini**. Üretimde seçilir (`/api/generate` `zam1/zam2 Month/Factor`) **ve sonradan revize edilebilir** (`/api/jobs/:id/apply` `edits.zam`). Zam değişince fiyat takvimi (SRP/WHS) + tüm forecast ciroları otomatik yeniden hesaplanır. Arayüz: SRP,WHS sayfasında zam ay + % kontrolü → Uygula.
- **Formüller:** Sisley şablon eşlemesi → `docs/formuller.md` + `src/engine/formulas.js`.
- **Gri ürünler:** **yeniden gelmeyecek** ürünler (`DELİST`/`GRİ`…). **Tüm bayilerde** sheet sonunda gri stil; şablon formülü: `IF(A="AKTİF"; Actual×Index/100; 0)` → forecast 0, indeks `IFERROR(...;"-")`.
  - `DURUM` alias’ları: `GRİ|GRI|PASİF|PASIF|DELİST|DELIST|DEAKTİFIST|INACTIVE|DISCONTINUED`
  - Forecast = 0, sipariş = 0; actual (geçmiş SO/SI) yazılır
  - Stoksuz gri satır **silinmez** (şablon sadakati); `stockCheck.greyZero` ile uyarılır
- **Katalog ↔ depo stok:** üretimi bloklamayan çapraz kontrol (`stockCheck`):
  - `missingStock` — katalogda var, stok dosyasında yok (L ürünlerde lansman−1 aydan önce normal)
  - `orphanStock` — stokta var, katalogda yok
  - `greyZero` — gri ve stoksuz (uyarı; satır yine görünür)
  - `greyDropped` — eski alan (artık 0; satırlar düşülmez)
  - `aktifNoStock` — AKTİF ama depo/yoldaki 0
  - `greyKept` — çıktıdaki gri satır sayısı
- **Bayi sheet’leri:**
  - Ana bayiler (ayrı sheet): **BEYMEN, SEPHORA, SEVİL, COMMUNITE**; **BOYNER** markaya göre opsiyonel.
  - **DİĞER** sheet: kalan tüm küçük bayiler — örn. Kağan Parfümeri, MRA Turizm, Zümrüt Parfümeri, Altuğ, Bioritm, Dilay, vb. (Özcan `BAYI_NOKTA`’da `ARC.KAG`, `ARC.MRA`, `ARC.ZUM`…).
    - **DİĞER sadece SI forecast:** bu bayilerden SO verisi alınmaz. SO forecast = 0; **SI forecast doğrudan** `ROUND(IF(A="AKTİF", SI_actual × index/100, 0))` (SO’dan türetilmez). Index kaynağı: **INDEX DATA SI**. (İstisnai bazı markalardan SO alınabilir — ileride marka bazlı istisna.)
- **Bayi noktaları:** kaynak muhtemelen **SQL**; şimdilik Özcan dosyası. Dosyadaki mağaza sayısı **kaynak gerçek** (ör. SEPHORA 49 → 49).
  - Kod map: `ARC.BYP→BEYMEN`, `ARC.SPH→SEPHORA`, `ARC.SEV→SEVİL`, `ARC.COM→COMMUNITE`, `ARC.BOY→BOYNER`, geri kalan → `DİĞER`.
- **Depo stok:** **Özcan Bey** — `STOK.xlsx` (`STOKKODU`, `ENVANTERMIKTARI`, `MARKA`…). Marka filtresi üretimde uygulanır (SISLEY → 733 SKU).

---

## Toplantı notları — 24 Kasım 2026

| Konu | Karar / aksiyon | Kaynak / sahip |
|------|-----------------|----------------|
| Ana akış | Yıllık forecast → her ay SO yükle → kontrol → forecast güncelle | Ürün vizyonu |
| Diğer bayiler | Veriler bize iletilecek | Karşı taraf |
| Gri satırlar | Stok var, yeniden gelmeyecek; stok bitmeden silinmez; **tüm bayilerde** var | Operasyon kuralı |
| Bayi noktaları | Muhtemel SQL entegrasyonu | IT / biz |
| Depo stok | Özcan Bey’den alınacak | Özcan Bey |
| Katalog–stok | Sürekli çapraz kontrol | Modül kuralı |
| Pareto | **6 ayda bir** hesap (3 ay değil); **adet bazlı, bayi bazlı** | Planlama |
| Lansman adet | Ürün/marka bazlı değişken; tarih değişince adet kilitli | Operasyon |
| Raf min | Yurt dışı (ör. 3–4/mağaza); dağıtım = nokta × raf min, toplam %80 | Marka / yurt dışı |
