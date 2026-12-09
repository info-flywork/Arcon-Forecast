# Sisley şablon formülleri → kod

Kaynak: `samples/Sisley_27_ornek_taslak.xlsx`  
Uygulama: `src/engine/formulas.js` (+ `bayiForecast`, `pricing`, `indexCalc`, `lansman`, `siparis`, `writeWorkbook`)

Önizleme için Excel formül **string’i yazılmaz**; aynı mantık JS’te hesaplanıp değer olarak yazılır.

## BEYMEN / TOTAL / diğer bayiler

| Hücre | Excel | Kod |
|-------|--------|-----|
| O Index YTD | `(INDEX 2026 YTD / INDEX 2025 YTD)*100` | `indexYtd` / `computeIndexes` |
| P Index | Planlama indexi | `item.index` |
| V Actual SO | `SUMIFS('SO 2026'!…)` | `aggregateMonthly` → `soActual` |
| W Forecast SO | `ROUND(IF($A="AKTİF",V*$P/100,0),0)` | `soUnitForecast` |
| X / Z Index | `IFERROR(W/V*100,"-")` vb. | `indexRatio` |
| Y Actual 2027 SO | `SUMIFS('SO 2027'!…)` | `soActualFy` (şimdilik 0) |
| CJ Actual SO T/O | `SUMIFS('SO 2026'!$G:…)` ciro | `soActualCiro` |
| CK Forecast SO T/O | `W * VLOOKUP(PSF) * (1-CK$4)` CK$4=0.08 | `soToForecast` |
| EX Actual SI | `SUMIFS('SI 2026'!$U:…)` | `siActual` |
| EY Forecast SI | `ROUND(IF($A="L",0,W*EY$4),0)` EY$4=1 | `siUnitForecast` |
| EY Forecast SI (**DİĞER**) | `ROUND(IF($A="AKTİF", SI_actual*$P/100,0),0)` (SO yok) | `soUnitForecast(durum, siAct, index)` |
| HL Actual SI T/O | `SUMIFS('SI 2026'!$X:…)` | `siActualCiro` |
| HM Forecast SI T/O | `VLOOKUP(WHS)*EY*(1-$I$3)` I$3=0.03 | `siToForecast` |
| Q/R YTD | `SUMIFS` aylık Actual/Forecast | `item.ytd.*` |
| TOTAL V/W/… | `BEYMEN+COMMUNITE+SEVİL+SEPHORA+DİĞER` | `buildTotal` / `sumBayiler` |

## ÖZET

Bayi satırları şablonda `BEYMEN!HM433` vb. toplam hücrelerine bağlı. Motor `buildOzet` ile aynı metrikleri (SELL-IN / LANSMAN / SELL-OUT × UNIT/T/O) yazar.

## LANSMAN

| Excel | Kod |
|--------|-----|
| `P = O*$P$8` (0.8) | `lansmanSplit` |
| TOTAL unit = bayi toplamı | `AO+BM+CK+DI+EG` → `totalUnitStart` |
| T/O = `Unit * VLOOKUP(WHS) * (1-$BA$3)` | `lansmanTo` / `byBayiMonthTo` |

## SRP,WHS

| Excel | Kod |
|--------|-----|
| Zam ayı `ROUND(önceki*$Q$5,0)` | `priceChain` / `buildPriceCalendar` |
| Taşıma `R=Q`, `S=R`… | aynı zincir |
| `AW = AY/1.2/1.4` | `srpTsfPsf` |
| `AX = AY/$AX$5` | `srpTsfPsf` |

## SİPARİŞ

| Excel | Kod |
|--------|-----|
| EURO = Adet × Exwork (`AC*$N`, `J=I*H`) | `siparisEuro` |
| 3 ay SI − depo − yoldaki | `siparisAdet` |
| Gri → sipariş 0 | `siparisAdet(..., grey=true)` |

## SİP. ÖZET

| Excel | Kod |
|--------|-----|
| `J = I*H` | `siparisEuro` |
| Sağ `X = O+R+U` | `sipOzetToplam` |
| `SUMIFS` aylık özet | `fillSipOzetRightSummary` |

## Sabitler (`DEFAULT_CONFIG` / `TEMPLATE_CONSTANTS`)

- `soToDiscount` = 0.08 (CK$4)
- `siToDiscount` = 0.03 (I$3)
- `soToSiFactor` = 1 (EY$4)
- `lansmanRatio` = 0.8
- `psfKdvFactor` = 1.2
- `tsfDivisor` = 1.4
