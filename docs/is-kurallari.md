# Onaylanan iş kuralları (Yelda / operasyon)

## İşleyiş (asıl senaryo)

1. **Yıllık üretim:** Karşı taraf / operasyon girdileri verir → modül **yıllık forecast** hesaplar (Excel + ekran).
2. **Aylık sell-out:** Her ay **SELL OUT dosyası** yüklenir (`/api/jobs/:id/sellout`) → seçilen ayın **Actual (forecast yılı)** kolonuna yazılır; Excel yenilenir.
3. **Kontrol:** Ekranda / Excel’de forecast vs gerçekleşen bakılır (“doğru mu?”).
4. **Düzeltme:** Gerekirse kullanıcı **sonraki ayların forecast’ini** günceller; Excel yenilenir.
5. Döngü ay ay devam eder (yıl boyunca).

> Özet: Bir kez yıllık forecast → her ay SO yükle → bak → gerekirse forecast güncelle.  
> Not: Dosyadaki yıl forecast yılıyla uyuşmazsa (ör. örnek 2026 SO), aynı **ay sırası** satırları hedef aya yazılır.

---

- **ABC eşikleri sabit:** kümülatif ciro %80 = A, %95 = B, kalan C.
- **Pareto (ABC) yenileme:** **6 ayda bir** yeniden hesaplanır (sürekli her üretiminde değişmez).
- **Lansman:** ilk girişin **%80**’i bayilere; **%20 depoda** kalır.
- **BOYNER:** markaya göre opsiyonel (Sisley, LP’te yok). `includeBoyner` ile açılır.
- **Index YTD:** çalışma ayına göre bir önceki aya kadar büyür (Kasım → Ocak–Ekim; Aralık → Ocak–Kasım).
- **Sipariş ufku:** her zaman **3 aylık** tahmin.
- **Zam:** genelde tüm markalarda 2 zam; ay/% markanın kendi Excel’inde belirlenir (tahmini).
- **Gri ürünler:** stoğu var ama **yeniden gelmeyecek** ürünler. Stok bitmeden katalogdan / forecast’ten silinmez. **Tüm bayilerde** geçerli (yalnızca Beymen değil; her bayi sheet’inde alttaki gri satırlar).
- **Katalog ↔ depo stok:** sürekli kontrol; katalogdaki SKU ile depo stok durumu tutarlı olmalı.
- **Diğer bayiler:** ayrı veri seti; bilgiler karşı taraftan gelecek (şimdilik placeholder / DİĞER).
- **Bayi noktaları:** kaynak muhtemelen **SQL**; dosya yükleme yerine/yanına DB’den alınacak.
- **Depo stok:** **Özcan Bey**’den gelecek.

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
| Pareto | 6 ayda bir hesap | Planlama |
