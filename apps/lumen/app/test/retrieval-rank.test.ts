import { describe, expect, test } from 'bun:test';
import { MAX_DOCS, MAX_DOC_CHARS, MAX_EXCERPT_CHARS, MAX_TOTAL_CHARS, computeDocCharCaps } from '../src/retrieval/outline-tree';
import { RETRIEVAL_PARAMS, prepare } from '../src/retrieval/rank';
import { methods, type Document, type Hit } from '../src/retrieval/types';

function assertValidHits(docs: Document[], hits: Hit[], limit: number): void {
  expect(hits.length).toBeLessThanOrEqual(limit);
  const docMap = new Map<string, Document>();
  for (const d of docs) {
    if (!docMap.has(d.id)) docMap.set(d.id, d);
  }
  const seen = new Set<string>();
  for (const hit of hits) {
    expect(seen.has(hit.id)).toBe(false);
    seen.add(hit.id);
    const doc = docMap.get(hit.id);
    expect(doc).toBeDefined();
    if (!doc) continue;
    expect(hit.start).toBeGreaterThanOrEqual(0);
    expect(hit.end).toBeGreaterThanOrEqual(hit.start);
    expect(hit.end).toBeLessThanOrEqual(doc.text.length);
    expect(hit.excerpt.length).toBeLessThanOrEqual(MAX_EXCERPT_CHARS);
    expect(hit.excerpt).toBe(doc.text.slice(hit.start, hit.end));
    expect(Number.isFinite(hit.score)).toBe(true);
    expect(hit.score).toBeGreaterThanOrEqual(0);
  }
}

describe('retrieval ranking algorithms', () => {
  test('deep nesting builds real heading paths and ignores headings inside fenced code blocks', () => {
    const docs: Document[] = [
      {
        id: 'arch',
        title: 'Architecture Spec',
        text: [
          '# Platform',
          'Overview of core services.',
          '',
          '## Storage',
          '```bash',
          '# Fake Comment Heading',
          '## Another Fake Heading',
          'echo "ok"',
          '```',
          '',
          '### Replication',
          'Synchronous writes across availability zones.',
          '',
          '#### Regional Quorum',
          'Requires three healthy replicas.',
          '',
          '##### Failover Timeout',
          'Automatic leader election triggers after 4500ms of missed heartbeats.',
        ].join('\n'),
      },
      {
        id: 'other',
        title: 'Release Notes',
        text: '# Changelog\nMinor formatting updates and dependency refresh.',
      },
    ];

    const search = prepare(docs);
    const hits = search('regional quorum failover timeout heartbeats', 'outline', 5);
    assertValidHits(docs, hits, 5);
    expect(hits.length).toBe(1);
    const top = hits[0];
    expect(top?.id).toBe('arch');
    expect(top?.path).toEqual([
      'Platform',
      'Storage',
      'Replication',
      'Regional Quorum',
      'Failover Timeout',
    ]);
    expect(top?.path).not.toContain('Fake Comment Heading');
    expect(top?.excerpt).toContain('4500ms');
  });

  test('supports formfeed pages, explicit Page N markers, and never fabricates paths for plain text', () => {
    const plainParagraphs = [
      'First paragraph explains initial workspace setup and basic preferences for everyday users across desktop environments. '.repeat(6),
      'Second paragraph covers local backup schedules, archive checksums, and incremental snapshotting routines for workstation drives. '.repeat(6),
      'Third paragraph details telemetry opt-out flags, offline diagnostics bundles, and crash symbol redaction before export. '.repeat(6),
      'Fourth paragraph specifies ceramic kiln firing temperatures reaching 1280C with slow overnight annealing cycles. '.repeat(5),
    ].join('\n\n');

    const docs: Document[] = [
      {
        id: 'ff-pdf',
        title: 'Compliance Manual',
        text: [
          'Cover overview and table of contents.',
          '# Billing Schedule\nQuarterly invoicing runs on the first business day.',
          '# Audit Trail\nImmutable ledger retention lasts exactly 7 years.',
        ].join('\f'),
      },
      {
        id: 'explicit-pages',
        title: 'Operations Runbook',
        text: [
          'Page 1 of 20',
          'Routine startup instructions for operators.',
          '',
          'Page 14 of 20',
          '## Emergency Cutover',
          'Deploy rollback tag v9-stable immediately when error budget burns out.',
        ].join('\n'),
      },
      {
        id: 'plain-prose',
        title: 'Studio Notes',
        text: plainParagraphs,
      },
    ];

    const search = prepare(docs);

    const ffHits = search('immutable ledger retention years', 'outline', 3);
    assertValidHits(docs, ffHits, 3);
    expect(ffHits[0]?.id).toBe('ff-pdf');
    expect(ffHits[0]?.path).toEqual(['Page 3', 'Audit Trail']);
    expect(ffHits[0]?.excerpt).toContain('7 years');

    const explicitHits = search('emergency cutover rollback tag v9', 'outline', 3);
    assertValidHits(docs, explicitHits, 3);
    expect(explicitHits[0]?.id).toBe('explicit-pages');
    expect(explicitHits[0]?.path).toEqual(['Page 14', 'Emergency Cutover']);
    expect(explicitHits[0]?.excerpt).toContain('v9-stable');

    const plainHits = search('ceramic kiln firing temperatures annealing', 'outline', 3);
    assertValidHits(docs, plainHits, 3);
    expect(plainHits[0]?.id).toBe('plain-prose');
    expect(plainHits[0]?.path).toEqual([]);
    expect(plainHits[0]?.excerpt).toContain('1280C');
    expect(plainHits[0]?.excerpt.length).toBeLessThanOrEqual(MAX_EXCERPT_CHARS);
  });

  test('outline disambiguates ambiguous evidence via ancestor headings both within and across documents', () => {
    const docs: Document[] = [
      {
        id: 'handbook',
        title: 'Company Handbook',
        text: [
          '# Billing',
          '## Enterprise',
          '### Grace Period',
          'Open invoices remain active for 30 calendar days before account suspension.',
          '',
          '# Security',
          '## API Keys',
          '### Grace Period',
          'Rotated credentials stay valid for 24 hours after revocation.',
        ].join('\n'),
      },
    ];

    const searchHandbook = prepare(docs);
    const billingHits = searchHandbook('enterprise billing grace period', 'outline', 3);
    assertValidHits(docs, billingHits, 3);
    expect(billingHits[0]?.path).toEqual(['Billing', 'Enterprise', 'Grace Period']);
    expect(billingHits[0]?.excerpt).toContain('30 calendar days');

    const keyHits = searchHandbook('rotated api keys grace period', 'outline', 3);
    assertValidHits(docs, keyHits, 3);
    expect(keyHits[0]?.path).toEqual(['Security', 'API Keys', 'Grace Period']);
    expect(keyHits[0]?.excerpt).toContain('24 hours');

    const crossDocs: Document[] = [
      {
        id: 'scattered',
        title: 'Mixed Guide',
        text: [
          '# Enterprise',
          'Enterprise plans include quarterly account reviews and dedicated onboarding calls.',
          '',
          '# Security',
          '## Token Rotation',
          '### Grace Period',
          'Rotated credentials expire after 24 hours with audit logging enabled.',
          '',
          '# Billing',
          'Billing contacts can download monthly receipts from the portal.',
        ].join('\n'),
      },
      {
        id: 'focused',
        title: 'Commercial Terms',
        text: [
          '# Billing',
          '## Enterprise',
          '### Grace Period',
          'Open invoices remain active for 30 calendar days before service pause.',
        ].join('\n'),
      },
    ];

    const searchCross = prepare(crossDocs);
    const crossHits = searchCross('enterprise billing grace period', 'outline', 2);
    assertValidHits(crossDocs, crossHits, 2);
    expect(crossHits[0]?.id).toBe('focused');
    expect(crossHits[0]?.path).toEqual(['Billing', 'Enterprise', 'Grace Period']);
  });

  test('retrieves late evidence buried near the end of a long document with exact offsets', () => {
    const fillerChapters: string[] = [];
    for (let i = 1; i <= 25; i += 1) {
      fillerChapters.push(
        `# Chapter ${i}\n## Routine Maintenance ${i}\n` +
          `Standard checklist item ${i} inspects telemetry counters, cleans temporary caches, and verifies worker health across nodes. `.repeat(9),
      );
    }
    const lateSection = [
      '# Chapter 26',
      '## Disaster Recovery',
      '### Cold Standby',
      'The cold standby promotion budget is 18 minutes via failover cluster omega-9.',
    ].join('\n');

    const longText = `${fillerChapters.join('\n\n')}\n\n${lateSection}`;
    expect(longText.length).toBeGreaterThan(25_000);
    expect(longText.length).toBeLessThan(MAX_DOC_CHARS);

    const docs: Document[] = [
      {
        id: 'short-distractor',
        title: 'Budget Summary',
        text: '# Overview\nAnnual department budget reviews happen every October.',
      },
      {
        id: 'long-manual',
        title: 'Infrastructure Manual',
        text: longText,
      },
    ];

    const search = prepare(docs);

    const outlineHits = search('cold standby promotion budget failover cluster omega', 'outline', 2);
    assertValidHits(docs, outlineHits, 2);
    expect(outlineHits[0]?.id).toBe('long-manual');
    expect(outlineHits[0]?.path).toEqual(['Chapter 26', 'Disaster Recovery', 'Cold Standby']);
    expect(outlineHits[0]?.start).toBeGreaterThan(25_000);
    expect(outlineHits[0]?.excerpt).toContain('18 minutes');
    expect(outlineHits[0]?.excerpt).toContain('omega-9');

    const lexicalHits = search('cold standby promotion budget failover cluster omega', 'lexical', 2);
    assertValidHits(docs, lexicalHits, 2);
    expect(lexicalHits[0]?.id).toBe('long-manual');
    expect(lexicalHits[0]?.path).toEqual([]);
    expect(lexicalHits[0]?.start).toBeGreaterThan(25_000);
    expect(lexicalHits[0]?.excerpt).toContain('omega-9');
  });

  test('ranks Vietnamese queries accurately across exact diacritics, NFD normalization, and unaccented ASCII', () => {
    const docs: Document[] = [
      {
        id: 'vi-distractor',
        title: 'Ghi chú dự án',
        text: '# Chính sách hoãn tiên\n## Tiến độ\nLịch trình có thể hoãn tối đa 7 ngày nếu thời tiết xấu.',
      },
      {
        id: 'vi-refund',
        title: 'Quy định thanh toán',
        text: '# Chính sách hoàn tiền\n## Thời hạn xử lý\nKhách hàng được hoàn tiền đầy đủ trong vòng 14 ngày làm việc.',
      },
      {
        id: 'vi-security',
        title: 'An toàn hệ thống',
        text: 'Trang 4\n# Bảo mật tài khoản\nMật khẩu phải xoay vòng định kỳ 90 ngày và bật xác thực hai lớp.',
      },
    ];

    const search = prepare(docs);

    const accented = search('chính sách hoàn tiền thời hạn', 'outline', 3);
    assertValidHits(docs, accented, 3);
    expect(accented[0]?.id).toBe('vi-refund');
    expect(accented[0]?.path).toEqual(['Chính sách hoàn tiền', 'Thời hạn xử lý']);
    expect(accented[0]?.excerpt).toContain('14 ngày');

    const nfdQuery = 'chính sách hoàn tiền thời hạn'.normalize('NFD');
    const nfdHits = search(nfdQuery, 'outline', 3);
    assertValidHits(docs, nfdHits, 3);
    expect(nfdHits[0]?.id).toBe('vi-refund');

    const unaccentedRefund = search('chinh sach hoan tien', 'outline', 3);
    assertValidHits(docs, unaccentedRefund, 3);
    expect(unaccentedRefund[0]?.id).toBe('vi-refund');

    const unaccentedSecurity = search('bao mat tai khoan', 'outline', 3);
    assertValidHits(docs, unaccentedSecurity, 3);
    expect(unaccentedSecurity[0]?.id).toBe('vi-security');
    expect(unaccentedSecurity[0]?.path).toEqual(['Trang 4', 'Bảo mật tài khoản']);
    expect(unaccentedSecurity[0]?.excerpt).toContain('90 ngày');
  });

  test('lexical BM25 is independent of headings and extracts the best matching passage', () => {
    const structuredDocs: Document[] = [
      {
        id: 'd1',
        title: 'Alpha',
        text: [
          '# Intro',
          'General orientation notes for new team members.',
          '',
          '## Telemetry',
          'Prometheus scrape interval defaults to 15 seconds with gzip compression.',
        ].join('\n'),
      },
      {
        id: 'd2',
        title: 'Beta',
        text: [
          '# Intro',
          'General orientation notes for new team members.',
          '',
          '## Storage',
          'Cold backups replicate nightly to archival object buckets.',
        ].join('\n'),
      },
    ];

    const strippedDocs: Document[] = structuredDocs.map((d) => ({
      ...d,
      text: d.text.replace(/^#{1,6}\s+/gm, ''),
    }));

    const searchStructured = prepare(structuredDocs);
    const searchStripped = prepare(strippedDocs);

    const h1 = searchStructured('prometheus scrape interval gzip', 'lexical', 5);
    const h2 = searchStripped('prometheus scrape interval gzip', 'lexical', 5);

    assertValidHits(structuredDocs, h1, 5);
    assertValidHits(strippedDocs, h2, 5);

    expect(h1.map((h) => h.id)).toEqual(['d1']);
    expect(h2.map((h) => h.id)).toEqual(['d1']);
    expect(h1[0]?.path).toEqual([]);
    expect(h2[0]?.path).toEqual([]);
    expect(h1[0]?.score).toBeCloseTo(h2[0]?.score ?? -1, 10);
    expect(h1[0]?.excerpt).toContain('15 seconds');
  });

  test('hybrid performs RRF fusion with optional vectorIds and classic respects vectorIds else input order', () => {
    const docs: Document[] = [
      {
        id: 'doc-a',
        title: 'Billing Guide',
        text: '# Refunds\nCustomer refund policy allows full credit within 14 days.',
      },
      {
        id: 'doc-b',
        title: 'Support Guide',
        text: '# Refunds\nCustomer refund policy grants fast credit within 14 days.',
      },
      {
        id: 'doc-vec',
        title: 'Legal Addendum',
        text: '# Financial Terms\nMonetary reimbursement windows close two weeks following settlement.',
      },
    ];

    const search = prepare(docs);

    const classicDefault = search('anything', 'classic', 2);
    assertValidHits(docs, classicDefault, 2);
    expect(classicDefault.map((h) => h.id)).toEqual(['doc-a', 'doc-b']);

    const classicVector = search('anything', 'classic', 3, ['doc-vec', 'missing-id', 'doc-b', 'doc-vec']);
    assertValidHits(docs, classicVector, 3);
    expect(classicVector.map((h) => h.id)).toEqual(['doc-vec', 'doc-b']);

    const hybridNoVec = search('customer refund policy 14 days', 'hybrid', 3);
    assertValidHits(docs, hybridNoVec, 3);
    expect(hybridNoVec.map((h) => h.id)).toEqual(['doc-a', 'doc-b']);

    const hybridWithVec = search('customer refund policy 14 days', 'hybrid', 3, ['doc-b', 'doc-vec']);
    assertValidHits(docs, hybridWithVec, 3);
    expect(hybridWithVec.map((h) => h.id)).toEqual(['doc-b', 'doc-a', 'doc-vec']);
    expect(hybridWithVec[0]?.path).toEqual(['Refunds']);
    expect(hybridWithVec[0]?.excerpt).toContain('refund policy');
  });

  test('enforces no-match empty results, unique document IDs, and deterministic ties', () => {
    const docs: Document[] = [
      {
        id: 'tie-b',
        title: 'Identical',
        text: '# Policy\nQuantum widget calibration runs every Tuesday.',
      },
      {
        id: 'tie-a',
        title: 'Identical',
        text: '# Policy\nQuantum widget calibration runs every Tuesday.',
      },
      {
        id: 'tie-a',
        title: 'Duplicate ID Should Be Ignored',
        text: '# Other\nDuplicate entry text.',
      },
    ];

    const search = prepare(docs);

    expect(search('nonexistentterm xyzzy', 'lexical', 5)).toEqual([]);
    expect(search('nonexistentterm xyzzy', 'outline', 5)).toEqual([]);
    expect(search('nonexistentterm xyzzy', 'hybrid', 5)).toEqual([]);
    expect(search('   ', 'outline', 5)).toEqual([]);
    expect(search('quantum widget', 'outline', 0)).toEqual([]);

    for (const method of methods) {
      const first = search('quantum widget calibration', method, 10);
      const second = search('quantum widget calibration', method, 10);
      assertValidHits(docs, first, 10);
      expect(first).toEqual(second);
      if (method !== 'classic') {
        expect(first.map((h) => h.id)).toEqual(['tie-a', 'tie-b']);
      }
    }
  });

  test('enforces bounded linear preprocessing limits across docs and characters', () => {
    const manyLengths = Array.from({ length: 1200 }, () => 40_000);
    const caps = computeDocCharCaps(manyLengths);
    expect(caps.length).toBe(MAX_DOCS);
    let total = 0;
    for (const c of caps) {
      expect(c).toBeLessThanOrEqual(MAX_DOC_CHARS);
      total += c;
    }
    expect(total).toBeLessThanOrEqual(MAX_TOTAL_CHARS);
    expect(RETRIEVAL_PARAMS.limits.maxDocs).toBe(1000);
    expect(RETRIEVAL_PARAMS.limits.maxDocChars).toBe(50_000);
    expect(RETRIEVAL_PARAMS.limits.maxTotalChars).toBe(2_000_000);

    const padding = 'Standard routine operational log line without rare tokens.\n'.repeat(900);
    expect(padding.length).toBeGreaterThan(MAX_DOC_CHARS);
    const oversizedDoc: Document = {
      id: 'huge',
      title: 'Oversized Log',
      text: `# Early Section\nUnique early marker alpha-77.\n\n${padding}\n# Tail Past Cap\nUnique tail marker zulu-99.`,
    };

    const search = prepare([oversizedDoc]);
    const earlyHits = search('alpha 77', 'outline', 3);
    assertValidHits([oversizedDoc], earlyHits, 3);
    expect(earlyHits[0]?.id).toBe('huge');
    expect(earlyHits[0]?.excerpt).toContain('alpha-77');

    const pastCapHits = search('zulu 99', 'outline', 3);
    expect(pastCapHits).toEqual([]);
  });
});
