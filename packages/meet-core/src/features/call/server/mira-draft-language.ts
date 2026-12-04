export function miraDraftLanguage(locale: 'en' | 'vi') {
  const terminology =
    locale === 'vi'
      ? 'Compose directly in Vietnamese as a Vietnamese teacher would. Use standard sách giáo khoa (SGK) terminology for the subject and grade or difficulty. Resolve words with several meanings by context. In the water cycle, use “giáng thủy” for water falling from clouds as rain, snow or hail. Use the familiar word “mưa” for rain specifically. Reserve “kết tủa” for a solid forming in a solution in chemistry.'
      : 'Compose directly in English as an English-speaking teacher would. Use standard classroom terminology for the subject and grade or difficulty.';
  return [
    terminology,
    'Avoid literal translations and false friends, even when the topic is supplied in another language.',
    'Before returning JSON, silently check that each term matches the concept described and is used consistently wherever that concept appears. Correct any mismatch.',
  ].join(' ');
}
