// Fingerprinted assets share the marketing document's immutable font policy.
export const latin = '/media/field-guide/nunitolatin.01ed7a3ab0d3.woff2';
export const vietnamese = '/media/field-guide/nunitovi.d107f72673f4.woff2';

export const fonts = `
@font-face{font-family:Nunito;src:url("${latin}") format("woff2");font-weight:400 900;font-display:swap}
@font-face{font-family:Nunito;src:url("${vietnamese}") format("woff2");font-weight:400 900;font-display:swap;unicode-range:U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB}
`;
