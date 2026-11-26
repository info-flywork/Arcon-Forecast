'use strict';

/**
 * Özcan Bey BAYI_NOKTA kodları → forecast sheet bayi adları
 */
const BAYI_KOD_MAP = {
  'ARC.BYP': 'BEYMEN',
  'ARC.BOY': 'BOYNER',
  'ARC.COM': 'COMMUNITE',
  'ARC.SEV': 'SEVİL',
  'ARC.SPH': 'SEPHORA',
  // diğer tekil noktalar DİĞER altında toplanır
  'ARC.ALG': 'DİĞER',
  'ARC.ALG.BR': 'DİĞER',
  'ARC.BIO': 'DİĞER',
  'ARC.DLY': 'DİĞER',
  'ARC.DLY.LTD': 'DİĞER',
  'ARC.GNR': 'DİĞER',
  'ARC.HRM': 'DİĞER',
  'ARC.KAG': 'DİĞER',
  'ARC.LVN.CTZ': 'DİĞER',
  'ARC.MAV': 'DİĞER',
  'ARC.MRA': 'DİĞER',
  'ARC.MSK': 'DİĞER',
  'ARC.VNS': 'DİĞER',
  'ARC.YVZ': 'DİĞER',
  'ARC.ZUM': 'DİĞER'
};

const NAME_HINTS = [
  [/BEYMEN/i, 'BEYMEN'],
  [/BOYNER/i, 'BOYNER'],
  [/COMMUNITE/i, 'COMMUNITE'],
  [/SEV[İI]L/i, 'SEVİL'],
  [/SEPHORA/i, 'SEPHORA']
];

function normalizeBayiKey(kod, adi) {
  const k = String(kod || '')
    .trim()
    .toUpperCase();
  if (BAYI_KOD_MAP[k]) return BAYI_KOD_MAP[k];
  // ARC.XXX kısmi eşleşme
  for (const [code, bayi] of Object.entries(BAYI_KOD_MAP)) {
    if (k === code || k.startsWith(code + '.')) return bayi;
  }
  const name = String(adi || '');
  for (const [re, bayi] of NAME_HINTS) {
    if (re.test(name) || re.test(k)) return bayi;
  }
  if (k) return 'DİĞER';
  return '';
}

module.exports = { BAYI_KOD_MAP, normalizeBayiKey };
