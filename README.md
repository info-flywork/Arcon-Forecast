# Arcon Forecast Excel Motoru

Marka bazlı yıllık forecast + lansman + sipariş Excel dosyasını otomatik üreten Node.js motoru.

## Kurulum

```bash
npm install
npm run extract-samples   # Sisley şablonundan örnek CSV'ler
npm run smoke             # duman testi
npm start                 # http://localhost:3847
```

## CLI

```bash
npm run generate
```

Çıktı: `output/forecast-SISLEY-2027.xlsx`

## Girdiler (`samples/`)

| Dosya | Açıklama |
|-------|----------|
| `catalog.csv` | SKU meta + fiyat |
| `index-data.csv` | SO YTD index kaynağı |
| `index-data-si.csv` | SI YTD (DİĞER) |
| `so-2026.csv` / `si-2026.csv` | Bayi×SKU×ay actual |
| `noktalar.csv` | Bayi nokta sayısı |
| `lansman.csv` | Lansman adet/tarih |
| `stok.csv` | Depo / yoldaki |
| `sip-ozet.csv` | Saleable + POSM |

## Kurallar (özet)

Ayrıntı: [`docs/is-kurallari.md`](docs/is-kurallari.md)

- Index = 2026 YTD / 2025 YTD × 100 — YTD son ayı `asOfMonth−1` (Kasım → Ekim; ilerledikçe büyür)
- Forecast = ROUND(Actual × Index/100) (AKTİF)
- ABC Pareto eşikleri sabit: ciro kümülatif %80 / %95
- Lansman: %80 bayilere, **%20 depoda**; BOYNER markaya göre opsiyonel (`includeBoyner`)
- Zam: marka Excel’inden (varsayılan Şubat/Temmuz %3)
- Sipariş ufku: her zaman **3 ay** SI − stok − yoldaki + karşılama
