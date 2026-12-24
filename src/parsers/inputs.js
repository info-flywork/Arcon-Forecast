'use strict';

const path = require('path');
const { readCsv, pick, toNumber, toInt } = require('./csv');
const { readFirstSheet, readXlsxSheets } = require('./xlsx');
const { normalizeBayiKey, normalizeSalesBayi } = require('./bayiMap');

const AY_ADI = {
  OCAK: 1, ŞUBAT: 2, SUBAT: 2, MART: 3, NİSAN: 4, NISAN: 4,
  MAYIS: 5, HAZİRAN: 6, HAZIRAN: 6, TEMMUZ: 7, AĞUSTOS: 8, AGUSTOS: 8,
  EYLÜL: 9, EYLUL: 9, EKİM: 10, EKIM: 10, KASIM: 11, ARALIK: 12
};

/** Ay değeri: 1–12 sayı ya da "OCAK", "Şubat" gibi Türkçe ay adı. */
function toMonth(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return 0;
  const n = toInt(s);
  if (n >= 1 && n <= 12) return n;
  return AY_ADI[s.toLocaleUpperCase('tr-TR')] || 0;
}

/** İlk geçerli ayı döndürür (sayısal kolon önce, yazılı ay adı sonra). */
function pickMonth(r, aliasGroups) {
  for (const aliases of aliasGroups) {
    const m = toMonth(pick(r, aliases));
    if (m) return m;
  }
  return 0;
}

/**
 * Ürün kodu: "x", "-", "#N/A" gibi yer tutucular boş sayılır (eşleşme barkodla yapılır).
 * Aksi halde "x" referanslı tüm satırlar birbirine eşleşir.
 */
const PLACEHOLDER_CODES = new Set(['X', '-', '--', '0', '#N/A', 'N/A', 'NA', 'YOK', '?']);
function cleanCode(v) {
  const s = String(v == null ? '' : v).trim();
  return PLACEHOLDER_CODES.has(s.toLocaleUpperCase('tr-TR')) ? '' : s;
}

async function loadTable(filePath) {
  if (!filePath) return [];
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv' || ext === '.txt') return readCsv(filePath);
  if (ext === '.xlsx' || ext === '.xls') return readFirstSheet(filePath);
  throw new Error(`Desteklenmeyen dosya: ${filePath}`);
}

function mapCatalog(rows) {
  return rows.map((r, i) => {
    // Şablon: AKTİF / L (yeşil lansman) / DELİST|GRİ …
    let durum = String(pick(r, ['durum', 'status']) || 'AKTİF').trim().toLocaleUpperCase('tr-TR');
    if (durum === 'LANSMAN') durum = 'L';
    return {
      id: i + 1,
      durum,
      lansmanTarihi: pick(r, ['lansman tarihi', 'lansman_tarihi', 'lansman tarihi̇']),
      aks: pick(r, ['aks']),
      commLine: pick(r, ['comm line', 'comm_line']),
      productHierarchy: pick(r, ['product hierarchy', 'hierarchy']),
      urun: pick(r, ['ürün', 'urun', 'product', 'ürün adı', 'urun adi']),
      cinsiyet: pick(r, ['cinsiyet', 'k, e, u', 'gender']),
      barkod1: cleanCode(pick(r, ['barkod-1', 'barkod1', 'arcon barkod', 'barkod'])),
      referans1: cleanCode(pick(r, ['referans-1', 'referans1', 'arcon referans', 'referans'])),
      barkod2: cleanCode(pick(r, ['barkod-2', 'barkod2'])),
      referans2: cleanCode(pick(r, ['referans-2', 'referans2'])),
      bayiDurum: pick(r, ['bayi durum', 'bayi_durum', 'bayi̇ durum']),
      abc: pick(r, ['abc', 'a,b,c']),
      psf2026: toNumber(pick(r, ['2026 psf', 'psf 2026', 'psf', 'perakende'])),
      whs2026: toNumber(pick(r, ['2026 whs', 'whs 2026', 'whs', 'tsf', 'toptan'])),
      exwork: toNumber(pick(r, ['exwork']))
    };
  }).filter((p) => p.referans1 || p.barkod1);
}

function mapIndex(rows, adetKeyAliases) {
  return rows.map((r) => ({
    yil: toInt(pick(r, ['yıl', 'yil', 'year', 'a'])),
    aySira: pickMonth(r, [['ay sıra', 'ay sira', 'ay', 'month', 'b']]),
    marka: pick(r, ['arcon marka', 'marka', 'c']),
    bayi: normalizeSalesBayi(pick(r, ['bayi', 'd'])),
    barkod: cleanCode(pick(r, ['arcon barkod', 'barkod', 'e'])),
    referans: cleanCode(pick(r, ['arcon referans', 'referans', 'f'])),
    adet: toNumber(pick(r, adetKeyAliases))
  })).filter((x) => x.yil && (x.barkod || x.referans));
}

function mapSales(rows, kind) {
  // SO: Bayi, Referans, Barkod, Adet, Ciro, Ay Sıra, Yıl
  // SI: C/H ÜNVANI as bayi, STOK KODU as ref, BARKODU, NET MİKTAR, NET TUTAR, AY, YIL
  return rows.map((r) => {
    if (kind === 'SO') {
      return {
        bayi: normalizeSalesBayi(pick(r, ['bayi', 'a'])),
        referans: cleanCode(pick(r, ['arcon referans', 'referans', 'c', 't'])),
        barkod: cleanCode(pick(r, ['arcon barkod', 'barkod', 'd'])),
        adet: toNumber(pick(r, ['adet', 'e'])),
        ciro: toNumber(pick(r, ['ciro kdv hariç', 'ciro kdv haric', 'ciro', 'g', 'f'])),
        aySira: pickMonth(r, [['ay sıra', 'ay sira'], ['ay', 'j']]),
        yil: toInt(pick(r, ['yıl', 'yil', 'l'])),
        marka: pick(r, ['arcon marka', 'marka', 'm'])
      };
    }
    return {
      bayi: normalizeSalesBayi(pick(r, ['c/h ünvanı', 'c/h unvani', 'bayi', 'firma'])),
      referans: cleanCode(pick(r, ['stok kodu', 'arcon referans', 'referans'])),
      barkod: cleanCode(pick(r, ['barkodu', 'arcon barkod', 'barkod'])),
      adet: toNumber(pick(r, ['net miktar', 'si adet', 'adet'])),
      ciro: toNumber(pick(r, ['net tutar', 'ciro'])),
      aySira: pickMonth(r, [['ay sira', 'ay sıra'], ['ay'], ['fatura ayı']]),
      yil: toInt(pick(r, ['yıl', 'yil'])),
      marka: pick(r, ['marka', 'arcon marka'])
    };
  }).filter((x) => x.aySira && (x.referans || x.barkod));
}

/**
 * Bayi noktaları — iki format:
 * 1) Özet: Bayi, Nokta Sayisi
 * 2) Özcan BAYI_NOKTA: BAYI KODU, BAYI ADI, MAĞAZA KODU, MAĞAZA ADI (mağaza satırları → agregasyon)
 */
/** Marka adı eşleşmesi: "DOLCE&GABBANA" = "DOLCE & GABBANA", "RABANNE" ⊂ "PACO RABANNE". */
function markaKey(v) {
  return String(v || '').toLocaleUpperCase('tr-TR').replace(/[^A-Z0-9ÇĞİÖŞÜ]/g, '');
}
function markaEslesir(a, b) {
  const x = markaKey(a);
  const y = markaKey(b);
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

/**
 * Bayi-Mağaza-Marka dosyası (MARKA ADI kolonu) ise yalnızca o markanın mağazaları.
 * Dönen dizi: bayi bazında nokta sayısı. `brandFiltered` = marka kolonuna göre süzüldü.
 */
function mapNoktalar(rows, opts = {}) {
  let src = rows || [];
  let brandFiltered = false;
  const brand = opts.brand ? String(opts.brand).trim() : '';
  const hasMarkaCol = src.some((r) => pick(r, ['marka adi', 'marka adı', 'marka']) !== '');
  if (brand && hasMarkaCol) {
    src = src.filter((r) => markaEslesir(pick(r, ['marka adi', 'marka adı', 'marka']), brand));
    brandFiltered = true;
  }
  const out = mapNoktalarRows(src);
  Object.defineProperty(out, 'brandFiltered', { value: brandFiltered, enumerable: false });
  return out;
}

function mapNoktalarRows(rows) {
  const mapped = (rows || []).map((r) => {
    const kod = pick(r, ['bayi kodu', 'bayi kod', 'cari kod']);
    const adi = pick(r, ['bayi adi', 'bayi adı', 'bayi', 'firma']);
    const magazaKodu = pick(r, ['magaza kodu', 'mağaza kodu', 'magaza kod', 'mağaza kod', 'kod']);
    const magazaAdi = pick(r, ['magaza adi', 'mağaza adi', 'mağaza adı', 'magaza', 'mağaza', 'ad']);
    const explicit = toInt(pick(r, ['nokta', 'nokta sayisi', 'nokta sayısı', 'count']));
    const bayi = normalizeBayiKey(kod, adi) || String(adi || kod || '').toUpperCase();
    return {
      bayi,
      bayiKodu: kod || '',
      bayiAdi: adi || '',
      noktaSayisi: explicit > 0 ? explicit : magazaKodu || magazaAdi ? 1 : 0,
      magazaKodu: magazaKodu || '',
      magazaAdi: magazaAdi || ''
    };
  }).filter((x) => x.bayi);

  // Mağaza satırlarını bayi bazında topla (Özcan formatı)
  const hasStoreRows = mapped.some((x) => x.magazaKodu || x.magazaAdi);
  if (!hasStoreRows) return mapped;

  const byBayi = new Map();
  for (const row of mapped) {
    if (!byBayi.has(row.bayi)) {
      byBayi.set(row.bayi, {
        bayi: row.bayi,
        noktaSayisi: 0,
        magazaKodu: '',
        magazaAdi: '',
        stores: new Set()
      });
    }
    const agg = byBayi.get(row.bayi);
    const sid = row.magazaKodu || row.magazaAdi || `${row.bayi}-${agg.noktaSayisi}`;
    if (!agg.stores.has(sid)) {
      agg.stores.add(sid);
      agg.noktaSayisi += row.noktaSayisi > 0 ? row.noktaSayisi : 1;
    }
  }
  return [...byBayi.values()].map(({ bayi, noktaSayisi }) => ({
    bayi,
    noktaSayisi,
    magazaKodu: '',
    magazaAdi: ''
  }));
}

function mapLansman(rows) {
  return rows.map((r) => ({
    referans: pick(r, ['referans', 'referans-1', 'arcon referans']),
    barkod: pick(r, ['barkod', 'barkod-1', 'arcon barkod']),
    urun: pick(r, ['ürün', 'urun', 'product']),
    lansmanTarihi: pick(r, ['lansman tarihi', 'lansman', 'tarih']),
    ilkGirisAdet: toInt(pick(r, ['lansman adet', 'ilk giris', 'ilk giriş', 'adet', 'qty'])),
    rafMin: toInt(pick(r, ['raf min', 'raf', 'min'])) || 0,
    overrides: {} // bayi -> adet opsiyonel kolonlar
  })).filter((x) => x.referans || x.barkod);
}

/** Para: "1.234,50" · "1234.5" · 1234.5 */
function toMoney(v) {
  let t = String(v == null ? '' : v).replace(/[^0-9.,-]/g, '');
  if (t.includes(',') && t.lastIndexOf(',') > t.lastIndexOf('.')) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(/,/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? n : 0;
}

/** Fiyat kolonu; başlığında "KDV dahil" yazıyorsa KDV'siz hâli döner */
function pickFiyat(r, adlar) {
  const col = Object.keys(r).find((k) => adlar.some((a) => k === a || k.split(/[^a-z0-9]+/).includes(a)) && r[k] !== '');
  if (!col) return null;
  const n = toMoney(r[col]);
  return /kdv\s*(dahil|li)/.test(col) && !/haric/.test(col) ? Math.round((n / 1.2) * 100) / 100 : n;
}

/** Barkod / referans dışındaki kod kolonları (uniq kod, ürün kodu, stok kodu…) */
function digerKodlar(r) {
  return Object.keys(r)
    .filter((k) => /uniq|unique|kod|code|sku|material|item|article|barkod|barcode|ean|upc|referans|reference|\bref\b/.test(k) && !/bayi|cari|magaza/.test(k))
    .map((k) => String(r[k] || '').trim())
    .filter(Boolean);
}

/**
 * Depo stok — iki format:
 * 1) Referans, Barkod, Depo Stok, Yoldaki, Tester Stok
 * 2) Özcan STOK: STOKKODU, STOKADI, MARKA, SEKTOR, ENVANTERMIKTARI
 * İsteğe bağlı PSF ve WHS kolonları (Ocak başlangıç fiyatı).
 */
function mapStok(rows, opts = {}) {
  const brandFilter = opts.brand ? String(opts.brand).trim() : '';
  const opsiyonel = (r, adlar) => {
    const v = pick(r, adlar);
    return v === '' ? null : toNumber(v);
  };
  return (rows || [])
    .map((r) => {
      const marka = String(pick(r, ['marka', 'arcon marka']) || '').trim();
      if (brandFilter && marka && !markaEslesir(marka, brandFilter)) return null;
      return {
        referans: pick(r, ['stokku', 'stokkodu', 'stok kodu', 'referans', 'arcon referans']),
        barkod: pick(r, ['barkod', 'arcon barkod']),
        kodlar: digerKodlar(r),
        urunAdi: pick(r, ['stokadi', 'stok adi', 'stok adı', 'ürün', 'urun']),
        marka,
        sektor: pick(r, ['sektor', 'sektör']),
        depoStok: toNumber(
          pick(r, ['envantermiktari', 'envanter miktari', 'envanter miktarı', 'depo stok', 'stok', 'adet', 'qty'])
        ),
        yoldaki: opsiyonel(r, ['yoldaki', 'gelen', 'transit']),
        testerStok: opsiyonel(r, ['tester stok', 'tester']),
        psf: pickFiyat(r, ['psf', 'srp', 'perakende']),
        whs: pickFiyat(r, ['whs', 'tsf', 'toptan'])
      };
    })
    .filter((x) => x && (x.referans || x.barkod));
}

/**
 * Bayi-Mağaza-Marka dosyasındaki mağazalar (marka kolonu varsa yalnızca o marka).
 * İsteğe bağlı AĞIRLIK kolonu bayinin adedinin mağazalara dağılımını belirler; yoksa eşit bölünür.
 */
function mapMagazalar(rows, opts = {}) {
  const brand = opts.brand ? String(opts.brand).trim() : '';
  const markaOf = (r) => pick(r, ['marka adi', 'marka adı', 'marka']);
  const markali = (rows || []).some((r) => markaOf(r) !== '');
  const out = new Map();
  for (const r of rows || []) {
    if (brand && markali && !markaEslesir(markaOf(r), brand)) continue;
    const kod = String(pick(r, ['mağaza kodu', 'magaza kod']) || '').trim();
    const ad = String(pick(r, ['mağaza adı', 'magaza adi']) || '').trim();
    if (!kod && !ad) continue;
    const bayiAdi = pick(r, ['bayi adi', 'bayi adı', 'bayi']);
    const bayi = normalizeBayiKey(pick(r, ['bayi kodu', 'bayi kod', 'cari kod']), bayiAdi) || 'DİĞER';
    const w = pick(r, ['ağırlık', 'agirlik']);
    out.set(`${bayi}|${kod || ad}`, {
      bayi, kod: kod || ad, ad: ad || kod, firma: bayiAdi || '', sehir: pick(r, ['sehir', 'şehir', 'il']) || '',
      agirlik: w === '' ? null : Math.max(0, toMoney(w))
    });
  }
  return [...out.values()];
}

function mapSipOzet(rows) {
  return rows.map((r) => ({
    faturaAy: pick(r, ['faturalama ayı', 'faturalama ayi', 'ay', 'a']),
    ocd: pick(r, ['ocd', 'b']),
    referans: pick(r, ['referans', 'c']),
    barkod: pick(r, ['barkod', 'd']),
    urunAdi: pick(r, ['ürün adı', 'urun adi', 'ürün', 'e']),
    sektor: pick(r, ['sektör', 'sektor', 'f']),
    sektor1: pick(r, ['sektör1', 'sektor1', 'g']),
    exwork: toNumber(pick(r, ['exwork', 'h'])),
    adet: toInt(pick(r, ['adet', 'i']))
  })).filter((x) => {
    if (!(x.referans || x.urunAdi)) return false;
    // Dosyada mükerrer başlık satırı olabilir → ele
    const ref = String(x.referans || '').trim().toLocaleLowerCase('tr');
    const ad = String(x.urunAdi || '').trim().toLocaleLowerCase('tr');
    const fa = String(x.faturaAy || '').trim().toLocaleLowerCase('tr');
    if (ref === 'referans' || ad === 'ürün adı' || ad === 'urun adi' || fa === 'faturalama ayı') return false;
    return true;
  });
}

function catalogFromIndex(indexRows = []) {
  const byKey = new Map();
  for (const r of indexRows) {
    const key = r.referans || r.barkod;
    if (!key || byKey.has(key)) continue;
    byKey.set(key, {
      id: byKey.size + 1,
      durum: 'AKTİF',
      lansmanTarihi: '',
      aks: '',
      commLine: '',
      productHierarchy: '',
      urun: key,
      cinsiyet: '',
      barkod1: r.barkod || '',
      referans1: r.referans || '',
      barkod2: '',
      referans2: '',
      bayiDurum: '',
      abc: '',
      psf2026: 0,
      whs2026: 0,
      exwork: 0
    });
  }
  return Array.from(byKey.values());
}

function salesFromIndex(indexRows = []) {
  return (indexRows || [])
    .filter((r) => r.yil && r.aySira && (r.referans || r.barkod))
    .map((r) => ({
      bayi: r.bayi || '',
      referans: r.referans || '',
      barkod: r.barkod || '',
      adet: r.adet || 0,
      ciro: 0,
      aySira: r.aySira,
      yil: r.yil,
      marka: r.marka || ''
    }));
}

/**
 * @param {object} files - { catalog, indexData, indexDataSi, so2026, si2026, noktalar, lansman, stok, sipOzet, brand? }
 */
async function parseAllInputs(files = {}) {
  const [
    catalogRaw,
    indexRaw,
    indexSiRaw,
    soRaw,
    siRaw,
    noktaRaw,
    lansmanRaw,
    stokRaw,
    sipOzetRaw
  ] = await Promise.all([
    loadTable(files.catalog),
    loadTable(files.indexData),
    loadTable(files.indexDataSi),
    loadTable(files.so2026),
    loadTable(files.si2026),
    loadTable(files.noktalar),
    loadTable(files.lansman),
    loadTable(files.stok),
    loadTable(files.sipOzet)
  ]);

  let catalog = mapCatalog(catalogRaw);
  const indexData = mapIndex(indexRaw, ['so adet', 'adet', 'g']);
  const indexDataSi = mapIndex(indexSiRaw, ['si adet', 'adet', 'g']);
  let so2026 = mapSales(soRaw, 'SO');
  let si2026 = mapSales(siRaw, 'SI');

  // TOTAL sheet / boş katalog → index’ten ürün listesi
  if (!catalog.length && (indexData.length || indexDataSi.length)) {
    catalog = catalogFromIndex([...indexData, ...indexDataSi]);
  }
  // SO/SI ham veri yoksa veya çok cılızsa index satırlarını actual olarak kullan
  if (so2026.length < 20 && indexData.length) so2026 = salesFromIndex(indexData);
  if (si2026.length < 20 && indexDataSi.length) si2026 = salesFromIndex(indexDataSi);

  const brand = files.brand || files.marka || '';
  const noktalar = mapNoktalar(noktaRaw, { brand });
  return {
    catalog,
    indexData,
    indexDataSi,
    so2026,
    si2026,
    noktalar,
    /** Bayi-Mağaza-Marka dosyasından: bu markanın satıldığı bayiler (yoksa null) */
    noktaBayiler: noktalar.brandFiltered ? noktalar.filter((n) => n.noktaSayisi > 0).map((n) => n.bayi) : null,
    lansman: mapLansman(lansmanRaw),
    magazalar: mapMagazalar(noktaRaw, { brand }),
    stok: mapStok(stokRaw, { brand }),
    sipOzet: mapSipOzet(sipOzetRaw)
  };
}

/** Şablon xlsx içinden örnek girdileri çıkarır */
async function extractFromTemplate(templatePath) {
  const sheets = await readXlsxSheets(templatePath, [
    'INDEX DATA',
    'INDEX DATA SI',
    'SO 2026',
    'SI 2026',
    'BEYMEN',
    'SİP. ÖZET'
  ]);
  return sheets;
}

/**
 * YD Karşılama dosyası: yurt dışının siparişe karşılık gönderebileceği adet.
 * Kolonlar: referans ve/veya barkod, karşılanan adet; isteğe bağlı ay ve birim fiyat (exwork).
 */
function mapYdKarsilama(rows) {
  return rows.map((r) => {
    const adetRaw = pick(r, [
      'karşılanan adet', 'karsilanan adet', 'karşılama adet', 'karsilama adet', 'yd karşılama', 'yd karsilama',
      'karşılanan', 'karsilanan', 'confirmed qty', 'confirmed', 'onaylanan', 'teyit', 'adet', 'qty', 'quantity', 'miktar'
    ]);
    const ayRaw = pick(r, ['ay', 'month']);
    let ay = toInt(ayRaw);
    if (!ay && ayRaw) {
      const s = String(ayRaw).trim().toLocaleLowerCase('tr-TR');
      const AY = ['ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran', 'temmuz', 'ağustos', 'eylül', 'ekim', 'kasım', 'aralık'];
      const i = AY.findIndex((a) => s.startsWith(a.slice(0, 3)));
      if (i >= 0) ay = i + 1;
    }
    return {
      referans: String(pick(r, ['referans-1', 'referans', 'ref', 'reference', 'sku', 'ürün kodu', 'urun kodu', 'material']) || '').trim(),
      barkod: String(pick(r, ['barkod-1', 'barkod', 'barcode', 'ean']) || '').trim(),
      kodlar: digerKodlar(r),
      urun: pick(r, ['ürün adı', 'urun adi', 'ürün', 'urun', 'product', 'description']),
      adet: adetRaw === '' ? null : toNumber(adetRaw),
      ay: ay >= 1 && ay <= 12 ? ay : null,
      fiyat: toNumber(pick(r, ['exwork', 'birim fiyat', 'unit price', 'fiyat', 'price']))
    };
  }).filter((r) => (r.referans || r.barkod || r.kodlar.length) && r.adet != null);
}

module.exports = {
  mapYdKarsilama,
  loadTable,
  parseAllInputs,
  mapCatalog,
  mapIndex,
  mapSales,
  mapNoktalar,
  mapLansman,
  mapStok,
  mapMagazalar,
  mapSipOzet,
  extractFromTemplate
};
