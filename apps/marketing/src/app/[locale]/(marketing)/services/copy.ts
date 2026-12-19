/**
 * Copy for `/services`, from the team's approved design (artifact v6.2,
 * 19 Dec 2026). Every string is final: facts the team has not given yet are
 * left out instead of shown as placeholders. Prices are the team's own; the
 * Vietnamese prices are VND at the 26,000 VND/USD rate the team confirmed.
 * The team location and VAT lines wait for the team's confirmation.
 */

export type ServicesLocale = 'en' | 'vi';

type Pair = readonly [title: string, body: string];

export interface ServicesCopy {
  seo: { title: string; description: string };
  nav: { home: string; language: string; contact: string };
  primaryCta: string;
  hero: {
    eyebrow: string;
    title: string;
    sub: string;
    trust: readonly string[];
    stage: readonly [design: string, build: string, launch: string];
    live: string;
  };
  offers: {
    title: string;
    cards: readonly (readonly [title: string, body: string, price: string])[];
    ai: readonly string[];
  };
  why: {
    title: string;
    points: readonly Pair[];
    timeZones?: {
      title: string;
      rows: readonly [string, string, string];
      note: string;
    };
    cadence: {
      title: string;
      weeks: readonly [string, string];
      key: readonly [string, string];
    };
  };
  ladder: {
    eyebrow: string;
    title: string;
    sub: string;
    steps: readonly LadderStep[];
    trust: readonly [string, string, string];
  };
  packages: {
    title: string;
    sub: string;
    name: string;
    description: string;
    tiers: readonly Tier[];
    labels: { delivery: string; revisions: string; popular: string };
    foot: string;
  };
  process: { title: string; steps: readonly Pair[]; tags: readonly string[] };
  faq: { title: string; items: readonly Pair[] };
  contact: { title: string; body: string };
  footer: string;
}

export type LadderStep = {
  kicker: string;
  title: string;
  sub: string;
  foot: string;
  cta: string;
  href: 'contact' | '#packages';
  highlight?: boolean;
} & (
  | { price: string; time: string; items: readonly string[] }
  | { rows: readonly (readonly [item: string, price: string])[] }
);

export interface Tier {
  name: string;
  price: string;
  scope: string;
  delivery: string;
  revisions: string;
  cta: string;
  popular?: boolean;
}

export const SERVICES_COPY: Record<ServicesLocale, ServicesCopy> = {
  en: {
    seo: {
      title: 'Software outsourcing from Vietnam · Tuturuuu',
      description:
        'Tuturuuu builds MVPs and AI-powered features for companies across Southeast Asia and Europe.',
    },
    nav: { home: 'Home', language: 'Language', contact: 'Contact' },
    primaryCta: 'Book a free consultation',
    hero: {
      eyebrow: 'Software outsourcing from Vietnam',
      title: 'Senior engineers who build your product like it’s their own',
      sub: 'Tuturuuu builds MVPs and AI-powered features for companies across Southeast Asia and Europe. It’s the same team behind the Tuturuuu open-source workspace, now working on your product.',
      trust: ['English-speaking team'],
      stage: ['design', 'build', 'launch'],
      live: 'live',
    },
    offers: {
      title: 'Two ways we can help',
      cards: [
        [
          'MVP development',
          'Go from idea to a working product in 8–12 weeks. We scope with you, design, build, and launch a web or mobile MVP that real users can try, then stay on to help it grow.',
          'From $5,800',
        ],
        [
          'AI integration',
          'Add AI to the product you already have: assistants, document processing, search, and automated workflows. We build it on production-ready infrastructure, not demos.',
          'Quoted per project',
        ],
      ],
      ai: [
        'assistants',
        'document processing',
        'search',
        'automated workflows',
      ],
    },
    why: {
      title: 'Why teams choose Tuturuuu',
      points: [
        [
          'We build our own product too.',
          'Tuturuuu runs an open-source workspace. We apply the same engineering standards to client work.',
        ],
        [
          'Your time zone, or close to it.',
          'Singapore and Malaysia are 1 hour ahead of us. With Europe, our afternoon overlaps your morning, so most questions get a same-day answer.',
        ],
        [
          'Senior talent at Vietnam rates.',
          'You get experienced engineers for a fraction of what a local hire costs in Singapore, Kuala Lumpur or Amsterdam.',
        ],
        [
          'Clear communication.',
          'Our team works in English, gives a weekly progress update, and shows you a live demo every sprint.',
        ],
      ],
      timeZones: {
        title: 'Your time zone, or close to it.',
        rows: ['Vietnam (GMT+7)', 'Singapore · Malaysia', 'Europe'],
        note: '1 hour ahead · our afternoon overlaps your morning',
      },
      cadence: {
        title: 'Weekly update, live demo every sprint',
        weeks: ['Week 1', 'Week 2'],
        key: ['weekly update', 'live demo'],
      },
    },
    ladder: {
      eyebrow: 'Pricing',
      title: 'Start small, then build',
      sub: 'Fixed prices for every step. See what you’ll pay before you talk to us.',
      steps: [
        {
          kicker: 'Step 1 · Start',
          title: 'Discovery sprint',
          sub: 'Not sure what to build or what it costs?',
          price: 'From $500',
          time: '3 to 14 days',
          items: [
            'Written scope and user stories',
            'Clickable wireframes',
            'Fixed-price quote',
          ],
          foot: 'Taken off your build within 30 days',
          cta: 'Book a sprint',
          href: 'contact',
        },
        {
          kicker: 'Step 2 · Quick wins',
          title: 'Fixed packages',
          sub: 'Small jobs, done in days',
          rows: [
            ['Bug fix and speed-up', '$300+'],
            ['Landing page', '$800+'],
            ['AI chatbot', '$1,500+'],
          ],
          foot: '50% to start, 50% on delivery.',
          cta: 'See packages',
          href: '#packages',
        },
        {
          kicker: 'Step 3 · Build',
          title: 'MVP or custom project',
          sub: 'Launch a product real users can try',
          price: 'From $5,800',
          time: '8 to 12 weeks',
          items: [
            'Design, build and launch',
            'Demo every 2 weeks',
            'You own all the code',
          ],
          foot: 'Paid 30 / 40 / 30 by milestone',
          cta: 'Get a quote',
          href: 'contact',
          highlight: true,
        },
      ],
      trust: [
        'Fixed price, no hourly surprises',
        'You own the code',
        'NDA on request',
      ],
    },
    packages: {
      title: 'Packages in detail',
      sub: 'Pick a tier and order. We confirm the scope within 1 business day.',
      name: 'Landing page',
      description:
        'A fast, mobile-first Next.js page with a CMS your team can edit.',
      tiers: [
        {
          name: 'Basic',
          price: '$800',
          scope: '1 page, up to 6 sections, from your design',
          delivery: '7 days',
          revisions: '2',
          cta: 'Order Basic',
        },
        {
          name: 'Standard',
          price: '$1,800',
          scope: 'Up to 4 pages, CMS, form, analytics',
          delivery: '14 days',
          revisions: '3',
          cta: 'Order Standard',
          popular: true,
        },
        {
          name: 'Premium',
          price: '$3,500',
          scope: 'Up to 8 pages, CMS, blog, design included',
          delivery: '21 days',
          revisions: 'Unlimited within scope',
          cta: 'Order Premium',
        },
      ],
      labels: {
        delivery: 'Delivery',
        revisions: 'Revisions',
        popular: 'Most chosen',
      },
      foot: '50% to start, 50% on delivery.',
    },
    process: {
      title: 'From first call to launch',
      steps: [
        [
          'Discovery call (free, 30 minutes).',
          'We learn about your goals, users and constraints.',
        ],
        [
          'Proposal within 3 business days.',
          'You get a clear scope, team, timeline and price.',
        ],
        [
          'Build in 2-week sprints.',
          'Each sprint ends with a live demo, and you can change priorities between sprints.',
        ],
        [
          'Launch and support.',
          'We ship to production, hand over the code and documentation, and stay on for maintenance if you want.',
        ],
      ],
      tags: ['30 min', '3 business days', '2-week sprints', 'code + docs'],
    },
    faq: {
      title: 'FAQ',
      items: [
        [
          'How much does it cost to outsource software development to Vietnam?',
          'MVPs start at $5,800. You’ll get a written estimate after a free 30-minute call.',
        ],
        [
          'How do you handle communication and time zones?',
          'The team works in English. You get a weekly written update and a live demo every two weeks. We’re 1 hour behind Singapore and Malaysia, and our afternoons overlap European mornings.',
        ],
        [
          'Who owns the code?',
          'You do. All code, designs and documentation are yours from the first invoice, under a written contract.',
        ],
        [
          'Can you sign an NDA?',
          'Yes. We sign an NDA before any detailed discussion if you ask.',
        ],
        [
          'What if I’m not happy with a developer?',
          'Tell us and we’ll replace them at no extra cost.',
        ],
      ],
    },
    contact: {
      title: 'Tell us what you’re building',
      body: 'Book a free 30-minute call or send a short brief. We reply within 4 business hours.',
    },
    footer: '© Tuturuuu',
  },
  vi: {
    seo: {
      title: 'Dịch vụ phát triển phần mềm trọn gói · Tuturuuu',
      description: 'Tuturuuu phát triển MVP và tích hợp AI cho doanh nghiệp.',
    },
    nav: {
      home: 'Trang chủ',
      language: 'Ngôn ngữ',
      contact: 'Liên hệ',
    },
    primaryCta: 'Đặt lịch tư vấn miễn phí',
    hero: {
      eyebrow: 'Dịch vụ phát triển phần mềm trọn gói',
      title:
        'Đội ngũ kỹ sư giàu kinh nghiệm, xây dựng sản phẩm như của chính mình',
      sub: 'Tuturuuu phát triển MVP và tích hợp AI cho doanh nghiệp. Chúng tôi cũng là đội ngũ đứng sau nền tảng làm việc mã nguồn mở Tuturuuu.',
      trust: ['MVP từ 150 triệu đồng'],
      stage: ['thiết kế', 'phát triển', 'ra mắt'],
      live: 'đã ra mắt',
    },
    offers: {
      title: 'Chúng tôi có thể giúp gì cho bạn',
      cards: [
        [
          'Phát triển MVP',
          'Biến ý tưởng thành sản phẩm chạy thật trong 8–12 tuần. Chúng tôi cùng bạn xác định phạm vi, thiết kế, phát triển và ra mắt ứng dụng web hoặc mobile, sau đó tiếp tục đồng hành khi sản phẩm phát triển.',
          'Từ 150 triệu đồng',
        ],
        [
          'Tích hợp AI',
          'Đưa AI vào sản phẩm và quy trình hiện có: trợ lý ảo, xử lý tài liệu, tìm kiếm thông minh và tự động hóa công việc. Xây dựng để chạy thật, không chỉ để demo.',
          'Báo giá theo dự án',
        ],
      ],
      ai: [
        'trợ lý ảo',
        'xử lý tài liệu',
        'tìm kiếm thông minh',
        'tự động hóa công việc',
      ],
    },
    why: {
      title: 'Vì sao doanh nghiệp chọn Tuturuuu',
      points: [
        [
          'Chúng tôi cũng làm sản phẩm của riêng mình.',
          'Tiêu chuẩn kỹ thuật dùng cho nền tảng Tuturuuu cũng được áp dụng cho dự án của bạn.',
        ],
        [
          'Chất lượng quốc tế, chi phí hợp lý.',
          'Công nghệ hiện đại và quy trình chuẩn, với mức giá phù hợp doanh nghiệp Việt.',
        ],
        [
          'Minh bạch từng bước.',
          'Báo cáo hằng tuần và demo sản phẩm sau mỗi sprint.',
        ],
      ],
      cadence: {
        title: 'Báo cáo hằng tuần, demo sau mỗi sprint',
        weeks: ['Tuần 1', 'Tuần 2'],
        key: ['báo cáo hằng tuần', 'demo'],
      },
    },
    ladder: {
      eyebrow: 'Bảng giá',
      title: 'Bắt đầu nhỏ, rồi xây dựng',
      sub: 'Giá cố định cho từng bước. Biết trước chi phí trước khi trao đổi với chúng tôi.',
      steps: [
        {
          kicker: 'Bước 1 · Bắt đầu',
          title: 'Sprint khám phá',
          sub: 'Chưa rõ nên làm gì hay chi phí bao nhiêu?',
          price: 'Từ 13 triệu đồng',
          time: '3 đến 14 ngày',
          items: [
            'Phạm vi và user story bằng văn bản',
            'Wireframe có thể bấm thử',
            'Báo giá cố định',
          ],
          foot: 'Được trừ vào chi phí dự án trong vòng 30 ngày',
          cta: 'Đặt sprint',
          href: 'contact',
        },
        {
          kicker: 'Bước 2 · Việc nhanh',
          title: 'Gói cố định',
          sub: 'Việc nhỏ, xong trong vài ngày',
          rows: [
            ['Sửa lỗi và tăng tốc', 'Từ 8 triệu đồng'],
            ['Landing page', 'Từ 21 triệu đồng'],
            ['Chatbot AI', 'Từ 39 triệu đồng'],
          ],
          foot: 'Trả 50% khi bắt đầu, 50% khi bàn giao.',
          cta: 'Xem các gói',
          href: '#packages',
        },
        {
          kicker: 'Bước 3 · Xây dựng',
          title: 'MVP hoặc dự án riêng',
          sub: 'Ra mắt sản phẩm người dùng thật có thể dùng thử',
          price: 'Từ 150 triệu đồng',
          time: '8 đến 12 tuần',
          items: [
            'Thiết kế, phát triển và ra mắt',
            'Demo mỗi 2 tuần',
            'Bạn sở hữu toàn bộ mã nguồn',
          ],
          foot: 'Thanh toán 30 / 40 / 30 theo mốc',
          cta: 'Nhận báo giá',
          href: 'contact',
          highlight: true,
        },
      ],
      trust: [
        'Giá cố định, không phát sinh theo giờ',
        'Bạn sở hữu mã nguồn',
        'Ký NDA khi bạn yêu cầu',
      ],
    },
    packages: {
      title: 'Chi tiết các gói',
      sub: 'Chọn gói và đặt hàng. Chúng tôi xác nhận phạm vi trong 1 ngày làm việc.',
      name: 'Landing page',
      description:
        'Trang Next.js nhanh, ưu tiên di động, có CMS để đội của bạn tự chỉnh sửa.',
      tiers: [
        {
          name: 'Cơ bản',
          price: '21 triệu đồng',
          scope: '1 trang, tối đa 6 mục, theo thiết kế của bạn',
          delivery: '7 ngày',
          revisions: '2',
          cta: 'Đặt gói Cơ bản',
        },
        {
          name: 'Tiêu chuẩn',
          price: '47 triệu đồng',
          scope: 'Tối đa 4 trang, CMS, biểu mẫu, analytics',
          delivery: '14 ngày',
          revisions: '3',
          cta: 'Đặt gói Tiêu chuẩn',
          popular: true,
        },
        {
          name: 'Cao cấp',
          price: '91 triệu đồng',
          scope: 'Tối đa 8 trang, CMS, blog, gồm thiết kế',
          delivery: '21 ngày',
          revisions: 'Không giới hạn trong phạm vi',
          cta: 'Đặt gói Cao cấp',
        },
      ],
      labels: {
        delivery: 'Bàn giao',
        revisions: 'Số lần chỉnh sửa',
        popular: 'Được chọn nhiều nhất',
      },
      foot: 'Trả 50% khi bắt đầu, 50% khi bàn giao.',
    },
    process: {
      title: 'Quy trình làm việc',
      steps: [
        [
          'Tư vấn miễn phí (30 phút).',
          'Tìm hiểu mục tiêu, người dùng và yêu cầu của bạn.',
        ],
        [
          'Báo giá trong 3 ngày làm việc.',
          'Phạm vi, nhân sự, tiến độ và chi phí rõ ràng.',
        ],
        [
          'Phát triển theo sprint 2 tuần.',
          'Demo sau mỗi sprint; bạn có thể điều chỉnh ưu tiên giữa các sprint.',
        ],
        [
          'Ra mắt và hỗ trợ.',
          'Triển khai, bàn giao mã nguồn và tài liệu, bảo trì nếu bạn cần.',
        ],
      ],
      tags: [
        '30 phút',
        '3 ngày làm việc',
        'sprint 2 tuần',
        'mã nguồn + tài liệu',
      ],
    },
    faq: {
      title: 'FAQ',
      items: [
        [
          'Chi phí thuê ngoài phát triển phần mềm là bao nhiêu?',
          'MVP từ 150 triệu đồng. Báo giá chi tiết sau buổi tư vấn miễn phí.',
        ],
        [
          'Ai sở hữu mã nguồn?',
          'Bạn sở hữu toàn bộ mã nguồn, thiết kế và tài liệu, theo hợp đồng.',
        ],
        [
          'Có ký NDA không?',
          'Có. Chúng tôi ký thỏa thuận bảo mật trước khi trao đổi chi tiết nếu bạn yêu cầu.',
        ],
      ],
    },
    contact: {
      title: 'Bạn đang muốn xây dựng gì?',
      body: 'Đặt lịch tư vấn 30 phút hoặc gửi mô tả ngắn. Chúng tôi phản hồi trong vòng 4 giờ làm việc.',
    },
    footer: '© Tuturuuu',
  },
};
