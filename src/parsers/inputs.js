'use strict';

const path = require('path');
const { readCsv, pick, toNumber, toInt } = require('./csv');
const { readFirstSheet, readXlsxSheets } = require('./xlsx');
const { normalizeBayiKey } = require('./bayiMap');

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
      barkod1: pick(r, ['barkod-1', 'barkod1', 'arcon barkod', 'barkod']),
      referans1: pick(r, ['referans-1', 'referans1', 'arcon referans', 'referans']),
      barkod2: pick(r, ['barkod-2', 'barkod2']),
      referans2: pick(r, ['referans-2', 'referans2']),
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
    aySira: toInt(pick(r, ['ay sıra', 'ay sira', 'ay', 'month', 'b'])),
    marka: pick(r, ['arcon marka', 'marka', 'c']),
    bayi: String(pick(r, ['bayi', 'd']) || '').toUpperCase(),
    barkod: pick(r, ['arcon barkod', 'barkod', 'e']),
    referans: pick(r, ['arcon referans', 'referans', 'f']),
    adet: toNumber(pick(r, adetKeyAliases))
  })).filter((x) => x.yil && (x.barkod || x.referans));
}

function mapSales(rows, kind) {
  // SO: Bayi, Referans, Barkod, Adet, Ciro, Ay Sıra, Yıl
  // SI: C/H ÜNVANI as bayi, STOK KODU as ref, BARKODU, NET MİKTAR, NET TUTAR, AY, YIL
  return rows.map((r) => {
    if (kind === 'SO') {
      return {
        bayi: String(pick(r, ['bayi', 'a']) || '').toUpperCase(),
        referans: pick(r, ['arcon referans', 'referans', 'c', 't']),
        barkod: pick(r, ['arcon barkod', 'barkod', 'd']),
        adet: toNumber(pick(r, ['adet', 'e'])),
        ciro: toNumber(pick(r, ['ciro kdv hariç', 'ciro kdv haric', 'ciro', 'g', 'f'])),
        aySira: toInt(pick(r, ['ay sıra', 'ay sira', 'ay', 'j'])),
        yil: toInt(pick(r, ['yıl', 'yil', 'l'])),
        marka: pick(r, ['arcon marka', 'marka', 'm'])
      };
    }
    return {
      bayi: String(pick(r, ['c/h ünvanı', 'c/h unvani', 'bayi', 'firma']) || '').toUpperCase(),
      referans: pick(r, ['stok kodu', 'arcon referans', 'referans']),
      barkod: pick(r, ['barkodu', 'arcon barkod', 'barkod']),
      adet: toNumber(pick(r, ['net miktar', 'si adet', 'adet'])),
      ciro: toNumber(pick(r, ['net tutar', 'ciro'])),
      aySira: toInt(pick(r, ['ay sira', 'ay sıra', 'fatura ayı', 'ay'])),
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
function mapNoktalar(rows) {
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

/**
 * Depo stok — iki format:
 * 1) Referans, Barkod, Depo Stok, Yoldaki, Tester Stok
 * 2) Özcan STOK: STOKKODU, STOKADI, MARKA, SEKTOR, ENVANTERMIKTARI
 */
function mapStok(rows, opts = {}) {
  const brandFilter = opts.brand ? String(opts.brand).trim().toUpperCase() : '';
  return (rows || [])
    .map((r) => {
      const marka = String(pick(r, ['marka', 'arcon marka']) || '').trim();
      if (brandFilter && marka && !marka.toUpperCase().includes(brandFilter)) {
        return null;
      }
      return {
        referans: pick(r, ['stokku', 'stokkodu', 'stok kodu', 'referans', 'arcon referans']),
        barkod: pick(r, ['barkod', 'arcon barkod']),
        urunAdi: pick(r, ['stokadi', 'stok adi', 'stok adı', 'ürün', 'urun']),
        marka,
        sektor: pick(r, ['sektor', 'sektör']),
        depoStok: toNumber(
          pick(r, ['envantermiktari', 'envanter miktari', 'envanter miktarı', 'depo stok', 'stok', 'adet', 'qty'])
        ),
        yoldaki: toNumber(pick(r, ['yoldaki', 'gelen', 'transit'])),
        testerStok: toNumber(pick(r, ['tester stok', 'tester']))
      };
    })
    .filter((x) => x && (x.referans || x.barkod));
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
  return {
    catalog,
    indexData,
    indexDataSi,
    so2026,
    si2026,
    noktalar: mapNoktalar(noktaRaw),
    lansman: mapLansman(lansmanRaw),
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
      adet: adetRaw === '' ? null : toNumber(adetRaw),
      ay: ay >= 1 && ay <= 12 ? ay : null,
      fiyat: toNumber(pick(r, ['exwork', 'birim fiyat', 'unit price', 'fiyat', 'price']))
    };
  }).filter((r) => (r.referans || r.barkod) && r.adet != null);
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
  mapSipOzet,
  extractFromTemplate
};
