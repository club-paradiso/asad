// Descriptive pilot only. These locales do not have release ceilings.
// FLEURS has no matching Uyghur or Traditional Chinese validation split here.
export const PILOT = [
  ["ja_jp","ja"],["th_th","th"],["uk_ua","uk"],["uz_uz","uz"],
  ["ne_np","ne"],["km_kh","km"],["my_mm","my"],["fil_ph","tl"],
  ["es_419","es"],["fr_fr","fr"],["de_de","de"],["pt_br","pt"],
  ["ar_eg","ar"],["bn_in","bn"],["ur_pk","ur"],["tr_tr","tr"],
].map(([config,code])=>({config,code,minimum:3,split:"validation"}));
