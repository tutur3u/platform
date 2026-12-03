import { describe, expect, it } from 'vitest';
import {
  comparisonForm,
  mentionsPrivateMeetDetail,
  publicSearchQuery,
} from './public-search-privacy';

describe('participant and workspace names', () => {
  it.each([
    ['Vietnamese year', 'Năm 2026 có sự kiện gì?', ['Nguyễn Văn Nam']],
    ['first person', 'Giúp mình tra giá vàng hôm nay', ['Lê Minh']],
    ['photo', 'Hình ảnh vệ tinh mới nhất của bão', ['Trần Anh']],
    ['digits', 'Top 2 universities in Vietnam', ['Guest 2']],
    ['single letter', 'What is a vector database?', ['Nguyen V. A']],
  ])('allows a %s word that is not a name', (_, question, names) => {
    expect(mentionsPrivateMeetDetail(question, { names })).toBe(false);
  });

  it.each([
    ['surname without accents', 'find Nguyen online', ['Nguyễn Anh']],
    ['given name with accents', 'Tìm thông tin về Phúc', ['Võ Hoàng Phúc']],
    ['given name typed plainly', 'tim thong tin ve phuc', ['Võ Hoàng Phúc']],
    ['đ name typed plainly', 'who is duc', ['Nguyễn Minh Đức']],
    ['plain name typed with accents', 'Tìm Phúc ở đâu', ['Nguyen Phuc']],
    ['plain name next to a common word', 'Năm nay ra sao', ['Nguyen Van Nam']],
    ['short name', 'Who is Bo Li?', ['Bo Li']],
    ['unspaced name', '李伟是谁？', ['李伟']],
    ['different case', 'what does NAM do', ['Nam']],
    ['zero-width split', 'who is Ph​úc', ['Võ Hoàng Phúc']],
    ['bidi control', 'who is ‮Nguyen', ['Nguyen Anh']],
    ['Cyrillic look-alike', 'who is Nguyеn', ['Nguyen Anh']],
    ['fullwidth form', 'ｗｈｏ ｉｓ Ｍｉｎｈ', ['Lê Minh']],
    ['dotted spelling', 'who is minh.le', ['Lê Minh']],
  ])('blocks a %s', (_, question, names) => {
    expect(mentionsPrivateMeetDetail(question, { names })).toBe(true);
  });

  it('blocks workspace names word by word', () => {
    expect(
      mentionsPrivateMeetDetail('Acme revenue 2025', {
        workspaces: ['Acme Holdings'],
      })
    ).toBe(true);
    expect(
      mentionsPrivateMeetDetail('RMIT campus', {
        workspaces: ['Acme Holdings'],
      })
    ).toBe(false);
  });
});

describe('room titles', () => {
  it.each([
    ['Acme layoffs', 'Acme layoffs Q3'],
    ['news about acme LAYOFFS', 'Acme layoffs Q3'],
    ['layoffs in tech this year', 'Acme layoffs Q3'],
    ['who joined the rmit Rehearsal?', 'RMIT rehearsal'],
    ['acme.layoffs', 'Acme layoffs Q3'],
    ['ＲＭＩＴ　ｒｅｈｅａｒｓａｌ', 'RMIT rehearsal'],
    ['sa thải là gì', 'Họp sa thải nhân sự'],
    ['Ai dạy lop toan 10a?', 'Lớp Toán 10A'],
    ['发布会几点开始', '产品发布会'],
  ])('blocks %j in a room titled %j', (question, title) => {
    expect(mentionsPrivateMeetDetail(question, { phrases: [title] })).toBe(
      true
    );
  });

  it.each([
    ['What is RMIT?', 'RMIT rehearsal'],
    ['What is Acme?', 'Acme layoffs Q3'],
    ['Công thức toán lớp 10', 'Lớp Toán 10A'],
    ['产品是什么', '发布会'],
  ])('allows %j in a room titled %j', (question, title) => {
    expect(mentionsPrivateMeetDetail(question, { phrases: [title] })).toBe(
      false
    );
  });
});

describe('identifiers', () => {
  const meetingId = '3f2b6c1e-8a4d-4b7e-9c0f-1a2b3c4d5e6f';
  it.each([
    ['an email', 'what is minh.le@example.com'],
    ['an international phone', 'whose number is +84 912 345 678'],
    ['a trunk-prefixed phone', 'ai có số 0912345678'],
    ['a NANP phone', 'call (555) 123-4567'],
    ['a UUID', `meeting ${meetingId}`],
    ['the meeting id without hyphens', meetingId.replaceAll('-', '')],
    ['the room code', 'join bs91fqmvp d7213csa9 nd7sz39w'],
    ['a room link', 'open https://example.com/r/bs91fqmvp'],
    ['a Meet link', 'what is at meet.tuturuuu.com/abc'],
    ['a Tuturuuu room path', 'tuturuuu.com/r/abc'],
    ['a Meet path on a subdomain', 'see app.tuturuuu.com/meet/abc'],
    ['a Meet link with a scheme', 'open https://meet.tuturuuu.com'],
    ['a Meet subdomain link', 'what is at www.meet.tuturuuu.com/abc'],
    [
      'a Meet link in another URL query',
      'https://evil.net/?u=meet.tuturuuu.com',
    ],
    ['a room path in another URL path', 'evil.net/tuturuuu.com/r/abc'],
  ])('blocks %s', (_, question) => {
    expect(
      mentionsPrivateMeetDetail(question, {
        identifiers: [meetingId, 'bs91fqmvp-d7213csa9-nd7sz39w'],
      })
    ).toBe(true);
  });

  it.each([
    ['a year range', 'GDP 2020-2025'],
    ['a subreddit', 'what is r/programming'],
    ['a public domain', 'what is example.com'],
    ['a hyphenated lookalike host', 'what is at evil-tuturuuu.com/meet'],
    ['a lookalike Meet host', 'what is evil-meet.tuturuuu.com.evil.net'],
    ['Tuturuuu as a subdomain label', 'what is tuturuuu.com.evil.net/meet'],
    ['Meet as a subdomain label', 'what is meet.tuturuuu.com.evil.net'],
    ['a longer label ending in the Meet host', 'what is xmeet.tuturuuu.com'],
    ['a longer label ending in the host', 'what is xtuturuuu.com/r'],
    ['a non-Meet Tuturuuu path', 'what is tuturuuu.com/meetings'],
    ['a Tuturuuu host with no Meet path', 'what is tuturuuu.com/about'],
  ])('allows %s', (_, question) => {
    expect(mentionsPrivateMeetDetail(question, {})).toBe(false);
  });
});

describe('bare phone numbers', () => {
  it.each([
    ['nine digits', 'whose number is 912345678'],
    ['country code without plus', 'call 84912345678'],
    ['grouped digits', 'who has 912 345 678'],
    // Every bare run of 9 to 15 digits blocks: a US number can end in 0000,
    // and digit groups shaped like years can still be a phone number.
    ['a US number ending in 0000', 'who answers 2125550000'],
    ['a grouped US number ending in 0000', 'call (212) 555-0000'],
    ['a round run', 'Vietnam has 100000000 people'],
    ['year-shaped groups', 'GDP in 2020 2021 2022'],
    ['Arabic-Indic digits', 'who has ٩١٢٣٤٥٦٧٨'],
    ['Devanagari digits', 'who has ९१२३४५६७८'],
    ['mixed-script digits', 'who has 912٣٤٥६७८'],
    ['em-dash groups', 'call 912—345—678'],
    ['spaced-dash groups', 'call 912 - 345 - 678'],
    ['slash groups', 'call 912/345/678'],
    ['adjacent nine-digit runs', 'compare 912345678 987654321'],
    ['a run longer than fifteen digits', 'card 4111111111111111'],
    ['digits glued to letters', 'ref x912345678y'],
    ['a next-line control between groups', 'call 912\u0085345\u0085678'],
    [
      'musical beam controls inside the number',
      'call 912\u{1d173}345\u{1d17a}678',
    ],
    ['middle dots between groups', 'call 912·345·678'],
    ['combining marks inside the number', 'call 91\u03012345\u0336678'],
    ['an ideographic space between groups', 'call 912\u3000345\u3000678'],
  ])('blocks %s', (_, question) => {
    expect(mentionsPrivateMeetDetail(question, {})).toBe(true);
  });

  it.each([
    ['eight digits', 'GDP 2020-2025'],
    ['a short number', 'top 10 universities in 2026'],
    ['digits split by commas', 'GDP in 2020, 2021, 2022'],
    ['groups split by more than three separators', 'scores 1234 -  - 56789'],
  ])('allows %s', (_, question) => {
    expect(mentionsPrivateMeetDetail(question, {})).toBe(false);
  });
});

describe('ticket keys of linked projects', () => {
  it.each([
    ['a two-character key', 'status of AB-12', ['AB']],
    ['a three-character key', 'what is ABC-7 about', ['ABC']],
    ['a key without a separator', 'news on abc7', ['ABC']],
    ['a key with a space', 'ab 12 details', ['AB']],
    ['a long key alone', 'what is PHOENIX', ['PHOENIX']],
    ['an en dash', 'status of AB–12', ['AB']],
    ['two spaces', 'status of AB  12', ['AB']],
    ['Arabic-Indic digits', 'status of AB-١٢', ['AB']],
    ['a glued number', 'status of AB12', ['AB']],
    ['a spaced em dash', 'status of AB — 12', ['AB']],
    ['a number sign', 'status of AB#12', ['AB']],
    ['full-width letters and digits', 'status of ＡＢ１２', ['AB']],
    ['a suffix after the number', 'about ABC7X', ['ABC']],
    ['a long key with a number', 'what is PHOENIX-12', ['PHOENIX']],
    ['a middle dot', 'status of AB·12', ['AB']],
    ['an underscore', 'status of AB_12', ['AB']],
    ['a colon', 'status of AB:12', ['AB']],
    ['a plus sign', 'status of AB+12', ['AB']],
    ['three symbols', 'status of AB*~|12', ['AB']],
  ])('blocks %s', (_, question, ticketKeys) => {
    expect(mentionsPrivateMeetDetail(question, { ticketKeys })).toBe(true);
  });

  it.each([
    ['a short key without a number', 'what is AB testing', ['AB']],
    ['a short key inside a word', 'about XABC7', ['ABC']],
    ['a short key and a far number', 'AB testing in 2026', ['AB']],
    ['a short key with four symbols before a number', 'AB*~|+12', ['AB']],
    ['a long key inside a word', 'phoenixes in myth', ['PHOENIX']],
  ])('allows %s', (_, question, ticketKeys) => {
    expect(mentionsPrivateMeetDetail(question, { ticketKeys })).toBe(false);
  });
});

describe('projects linked to the meeting', () => {
  it.each([
    ['the whole name', 'Phoenix release notes', ['Phoenix']],
    ['two name words', 'news about orbit relaunch', ['Project Orbit Relaunch']],
    ['a folded name', 'du an cam ranh mo rong', ['Dự án Cam Ranh']],
  ])('blocks %s', (_, question, projects) => {
    expect(mentionsPrivateMeetDetail(question, { projects })).toBe(true);
  });

  it('allows a single shared word of a longer project name', () => {
    expect(
      mentionsPrivateMeetDetail('what is a relaunch strategy', {
        projects: ['Project Orbit Relaunch'],
      })
    ).toBe(false);
  });
});

describe('room text', () => {
  const quoted = [
    'Our Q3 budget for the Hanoi warehouse lease is 4 billion',
    'Lịch họp với đối tác bên Đà Nẵng dời sang thứ sáu tuần sau',
  ];

  it.each([
    ['a copied sentence', 'budget for the Hanoi warehouse lease prices'],
    ['copied text without accents', 'doi tac ben da nang doi sang'],
  ])('blocks %s', (_, question) => {
    expect(mentionsPrivateMeetDetail(question, { quoted })).toBe(true);
  });

  it('allows a question that shares only a few words', () => {
    expect(
      mentionsPrivateMeetDetail('warehouse lease prices in Hanoi', { quoted })
    ).toBe(false);
  });
});

describe('comparisonForm', () => {
  it('normalizes width, controls and look-alikes before comparison', () => {
    expect(comparisonForm('Ｒ​МІТ')).toBe('rmit');
  });

  it('writes decimal digits of every script as ASCII digits', () => {
    expect(comparisonForm('١٢٣ ९८७ ０５ ๓')).toBe('123 987 05 3');
  });
});

describe('publicSearchQuery', () => {
  it.each([
    ['@mira giá vàng hôm nay?', 'giá vàng hôm nay?'],
    ['Hey @Mira, what is RMIT?', 'Hey what is RMIT?'],
    ['@mira: weather in Hanoi', 'weather in Hanoi'],
    ['(@mira) weather in Hanoi', 'weather in Hanoi'],
    ['@ttr @tuturuuu weather in Hanoi', 'weather in Hanoi'],
    ['email me@mira.dev', 'email me@mira.dev'],
    ['ask @mira.example about it', 'ask @mira.example about it'],
    ['@miracle is not a handle', '@miracle is not a handle'],
  ])('removes standalone assistant handles from %j', (question, query) => {
    expect(publicSearchQuery(question)).toBe(query);
  });

  it('bounds the query length', () => {
    expect(publicSearchQuery('x'.repeat(3000))).toHaveLength(2000);
  });
});
