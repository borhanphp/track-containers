// Container owner codes that belong to a shipping line, as code -> Terminal49 SCAC.
// Leasing companies' codes (TRHU, TEMU, TCNU...) are left out on purpose: their boxes move between lines.
//
// Checked 30 Dec 2026. Most were confirmed by asking Terminal49 about sample containers of each code.
// (r) = Terminal49 had few or no answers, so the registered owner on bic-code.org was used.
const BY_LINE = {
  MSCU: 'MSCU MSMU MSDU MEDU MSNU MSBU MSGU',
  MAEU: 'MAEU MRKU MSKU MRSU MNBU PONU MMAU MWCU SUDU HASU', // SUDU and HASU are Hamburg Sud, part of Maersk
  CMDU: 'CMAU CGMU ECMU APZU APHU APRU', // APZU, APHU and APRU are APL, part of CMA CGM
  ONEY: 'ONEU NYKU KKFU KKTU MOAU MORU MOTU MOFU',
  HLCU: 'HLBU HLXU HAMU FANU UACU UASU',
  COSU: 'CSNU CSLU CCLU', // CSLU, CCLU (r)
  OOLU: 'OOLU OOCU', // part of the COSCO group, so COSCO often carries these
  EGLV: 'EMCU EGSU EGHU EITU EISU',
  HDMU: 'HDMU HMMU KOCU',
  YMLU: 'YMLU YMMU',
  WHLC: 'WHLU WHSU',
  ZIMU: 'ZIMU ZCSU',
  PCIU: 'PCIU', // (r)
  '12PD': 'SITU', // SITC (r)
  SIKU: 'SIKU', // (r)
  SKLU: 'SKLU SKHU', // (r)
  KMTU: 'KMTU',
  TXZJ: 'TSSU',
  SMLM: 'SMCU',
};

export const OWNERS = Object.fromEntries(
  Object.entries(BY_LINE).flatMap(([scac, codes]) => codes.split(' ').map((code) => [code, scac])),
);
