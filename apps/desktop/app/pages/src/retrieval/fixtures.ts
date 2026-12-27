import type { Suite } from './types';

export const fixtures: Suite[] = [
  {
    name: 'Northwind Municipal Transit Operations (EN)',
    documents: [
      {
        id: 'nw-neg-fare',
        title: 'Zone B Weekend Bus Pass Refund Policy',
        text: [
          '# Zone B Weekend Bus Pass Refund Policy',
          '',
          '## Section 1: Eligible Bus Routes',
          'Weekend Zone B bus passes cover local arterial coaches and regional feeder loops.',
          'Holders experiencing a bus delay exceeding 30 minutes may request a partial fare credit within 24 hours.',
          '',
          '## Section 2: Ferry Transfer Exclusions',
          'Harbor Ferry tickets and Pier 4 marine charters are billed under a separate maritime tariff and are excluded from bus pass credits.',
        ].join('\n'),
      },
      {
        id: 'nw-neg-schedule',
        title: 'Winter Harbor Ferry Dry-Dock Maintenance Timetable',
        text: [
          '# Winter Harbor Ferry Dry-Dock Maintenance Timetable',
          '',
          '## Page 1 — Planned Hull Inspections',
          'Routine hull inspections occur every January between 01:00 and 04:30 when passenger sailings are suspended.',
          'No shuttle bridge operates during scheduled overnight dry-dock periods because regular ferry service is already closed.',
          '',
          '## Section 3: Pier 4 Gate Lighting Check',
          'Electrical crews inspect Pier 4 overhead stanchions on the first Tuesday of each quarter.',
        ].join('\n'),
      },
      {
        id: 'nw-neg-freight',
        title: 'Pier 9 Commercial Cargo Barge Permits',
        text: [
          '# Pier 9 Commercial Cargo Barge Permits',
          '',
          '## Section 1: Manifest Filing',
          'Freight operators docking at Pier 9 must file hazardous-free cargo manifests 12 hours prior to arrival.',
          'Passenger foot traffic and public transit shuttles are prohibited inside the Pier 9 container apron.',
        ].join('\n'),
      },
      {
        id: 'nw-ferry-policy',
        title: 'Harbor Ferry Passenger Charter',
        text: [
          '# Harbor Ferry Passenger Charter',
          '',
          '## Section 2: Mechanical Cancellation and Rebooking',
          'When a scheduled Harbor Ferry sailing is cancelled due to mechanical fault, passengers receive a full voucher within 48 hours of docking.',
          'Station agents automatically revalidate single-ride tickets onto the next available vessel or emergency shuttle bridge.',
          '',
          '## Section 4: Pier 4 Accessibility and Boarding',
          'At Pier 4, boarding ramps close 4 minutes before departure so deckhands can secure safety chains.',
          'Step-free boarding lanes remain staffed for wheelchair and stroller priority.',
        ].join('\n'),
      },
      {
        id: 'nw-rail-dispatch',
        title: 'Light Rail Dispatch Protocol',
        text: [
          '# Light Rail Dispatch Protocol',
          '',
          '## Section 1: Signal Fault Escalation',
          'During an amber track circuit alert, branch controllers hold trains at Northgate Junction for up to 6 minutes before initiating single-line working.',
          '',
          '## Section 3: Cross-Modal Ferry Shuttle Bridge',
          'Whenever Harbor Ferry sailings suspend at Pier 4, Route L2 shuttle buses depart Pier 4 every 10 minutes to connect directly with Central Concourse light rail platforms.',
        ].join('\n'),
      },
      {
        id: 'nw-incident-log',
        title: 'Q3 Pier Maintenance Bulletin',
        text: [
          '# Q3 Pier Maintenance Bulletin',
          '',
          '## Page 1 — Timber Piling Replacement',
          'Marine carpenters are replacing aged fender piles along the east face of Pier 4 through Friday.',
          '',
          '## Page 2 — Pier 4 Fender Repair',
          'During active crane work, all harbor vessels berth at Slip B during low tide to maintain safe under-keel clearance.',
          'Passengers transferring to Route L2 shuttle buses exit via Gate C.',
        ].join('\n'),
      },
      {
        id: 'nw-safety-audit',
        title: 'Annual Safety Audit Summary',
        text: [
          '# Annual Safety Audit Summary',
          '',
          '## Section 5: Emergency Lighting',
          'All commuter vessels and enclosed pier concourses passed quarterly load-bank tests.',
          'Verified backup battery packs sustain deck illumination for 90 minutes after main generator loss.',
        ].join('\n'),
      },
    ],
    cases: [
      {
        question:
          'How soon after a Harbor Ferry mechanical cancellation do passengers receive a full voucher?',
        expected: ['nw-ferry-policy'],
        evidence: 'passengers receive a full voucher within 48 hours of docking',
      },
      {
        question:
          'When Harbor Ferry sailings are suspended at Pier 4, how do passengers reach Central Concourse and when do boarding ramps close on normal sailings?',
        expected: ['nw-ferry-policy', 'nw-rail-dispatch'],
        evidence: 'Route L2 shuttle buses depart Pier 4 every 10 minutes',
      },
      {
        question:
          'During the Pier 4 fender repair, where do harbor vessels berth at low tide?',
        expected: ['nw-incident-log'],
        evidence: 'all harbor vessels berth at Slip B during low tide',
      },
      {
        question:
          'What are the signal fault hold limit at Northgate Junction and the emergency deck illumination duration?',
        expected: ['nw-rail-dispatch', 'nw-safety-audit'],
        evidence: 'backup battery packs sustain deck illumination for 90 minutes',
      },
      {
        question:
          'What is the monthly rental fee for a bicycle locker at Pier 9?',
        expected: [],
      },
    ],
  },
  {
    name: 'Sổ Tay Vận Hành Nông Trại Thủy Canh (VI)',
    documents: [
      {
        id: 'vi-neg-soil',
        title: 'Quy trình canh tác rau ăn lá trên đất hữu cơ ngoài trời',
        text: [
          '# Quy trình canh tác rau ăn lá trên đất hữu cơ ngoài trời',
          '',
          '## Mục 1: Cải tạo luống đất',
          'Đối với luống đất ngoài trời, độ pH đất mục tiêu là 6.5 bằng cách bón vôi nông nghiệp trước khi gieo hạt 10 ngày.',
          'Hệ thống tưới nhỏ giọt vận hành hai lần mỗi sáng và chiều, không dùng dung dịch tuần hoàn NFT trong nhà màng.',
        ].join('\n'),
      },
      {
        id: 'vi-neg-tomato',
        title: 'Quy cách đóng gói và kho lạnh cà chua bi',
        text: [
          '# Quy cách đóng gói và kho lạnh cà chua bi',
          '',
          '## Trang 1 — Kho lạnh cà chua bi',
          'Cà chua bi sau thu hoạch được giữ ở nhiệt độ 12°C để tránh tổn thương lạnh và mất độ giòn vỏ.',
          'Không áp dụng mức 12°C cho rau xà lách hoặc cải bó xôi ăn lá.',
        ].join('\n'),
      },
      {
        id: 'vi-neg-solar',
        title: 'Lịch bảo trì biến tần điện mặt trời',
        text: [
          '# Lịch bảo trì biến tần điện mặt trời',
          '',
          '## Mục 2: Vệ sinh tấm pin mái nhà màng',
          'Kỹ thuật viên điện kiểm tra tủ biến tần và cầu dao chống sét mỗi tháng một lần vào sáng thứ Sáu.',
        ].join('\n'),
      },
      {
        id: 'vi-nft-nutrient',
        title: 'Quy trình pha dinh dưỡng thủy canh NFT',
        text: [
          '# Quy trình pha dinh dưỡng thủy canh NFT',
          '',
          '## Mục 2: Ngưỡng EC và pH cho xà lách',
          'Trong giàn thủy canh hồi lưu NFT, cần duy trì pH từ 5.8 đến 6.2 và EC ở mức 1.4 mS/cm để rễ hấp thu đều khoáng chất.',
          '',
          '## Mục 3: Xử lý tảo trong bồn chứa',
          'Để hạn chế rêu tảo, phải che kín nắp bồn và bổ sung oxy hòa tan trên 7 mg/L bằng đĩa sục khí liên tục.',
        ].join('\n'),
      },
      {
        id: 'vi-cold-chain',
        title: 'Hướng dẫn bảo quản sau thu hoạch',
        text: [
          '# Hướng dẫn bảo quản sau thu hoạch',
          '',
          '## Trang 2 — Kho lạnh rau ăn lá',
          'Ngay sau khi thu hoạch xà lách thủy canh, đội đóng gói phải làm mát nhanh xuống 4°C trong vòng 30 phút sau cắt để giữ độ tươi.',
          'Rổ nhựa thực phẩm được xếp cách tường kho tối thiểu 15 cm để luồng khí lạnh lưu thông đều.',
        ].join('\n'),
      },
      {
        id: 'vi-pest-ipm',
        title: 'Quy trình phòng trừ sâu bệnh sinh học',
        text: [
          '# Quy trình phòng trừ sâu bệnh sinh học',
          '',
          '## Mục 4: Phun chế phẩm sinh học và cách ly thu hoạch',
          'Khi mật độ bọ trĩ vượt ngưỡng trên bẫy dính vàng, ngắt bơm hồi lưu trong 20 phút lúc phun lá.',
          'Bắt buộc tạm ngưng thu hoạch tối thiểu 48 giờ sau phun chế phẩm trước khi chuyển lô rau vào quy trình kho lạnh.',
        ].join('\n'),
      },
      {
        id: 'vi-water-qc',
        title: 'Kiểm định nguồn nước đầu vào',
        text: [
          '# Kiểm định nguồn nước đầu vào',
          '',
          '## Trang 1 — Chỉ tiêu clo dư',
          'Trước khi châm phân A/B vào bồn trung tâm, nồng độ clo dư đầu vào phải dưới 0.05 mg/L trước khi pha dinh dưỡng.',
          'Nếu vượt ngưỡng, nước phải qua cột lọc than hoạt tính 24 giờ.',
        ].join('\n'),
      },
    ],
    cases: [
      {
        question:
          'Ngưỡng pH và EC chuẩn cho xà lách trong hệ thống thủy canh NFT là bao nhiêu?',
        expected: ['vi-nft-nutrient'],
        evidence: 'duy trì pH từ 5.8 đến 6.2 và EC ở mức 1.4 mS/cm',
      },
      {
        question:
          'Sau khi cắt rau ăn lá, quy trình kho lạnh yêu cầu làm mát ở nhiệt độ nào và trong bao lâu?',
        expected: ['vi-cold-chain'],
        evidence: 'làm mát nhanh xuống 4°C trong vòng 30 phút sau cắt',
      },
      {
        question:
          'Sau khi phun chế phẩm sinh học cần tạm ngưng thu hoạch bao lâu và bảo quản lạnh rau ăn lá sau cắt như thế nào?',
        expected: ['vi-pest-ipm', 'vi-cold-chain'],
        evidence: 'tạm ngưng thu hoạch tối thiểu 48 giờ sau phun chế phẩm',
      },
      {
        question:
          'Chỉ tiêu clo dư nước đầu vào và mức oxy hòa tan chống tảo trong bồn thủy canh NFT được quy định ra sao?',
        expected: ['vi-water-qc', 'vi-nft-nutrient'],
        evidence:
          'nồng độ clo dư đầu vào phải dưới 0.05 mg/L trước khi pha dinh dưỡng',
      },
      {
        question:
          'Giá bán sỉ rau xà lách thủy canh tại hệ thống siêu thị là bao nhiêu mỗi kilôgam?',
        expected: [],
      },
    ],
  },
  {
    name: 'Bilingual Engineering & Vendor Onboarding (EN/VI)',
    documents: [
      {
        id: 'bi-neg-v1-archive',
        title: '[DEPRECATED v1] Legacy Backup Retention Policy',
        text: [
          '# [DEPRECATED v1] Legacy Backup Retention Policy',
          '',
          'Notice: This v1 policy is retired and superseded by Production Security Standard v2.',
          'Under the retired 2023 rule, nightly SFTP dumps were kept for 14 days without immutable locking.',
        ].join('\n'),
      },
      {
        id: 'bi-neg-sandbox',
        title: 'Local Sandbox Token and Test Fixture Rules',
        text: [
          '# Local Sandbox Token and Test Fixture Rules',
          '',
          '## Section 1: Ephemeral Dev Tokens',
          'Local developer sandboxes use disposable mock keys that expire automatically every 12 hours.',
          'Sandbox backups are never replicated to cold object storage and carry no audit SLA.',
        ].join('\n'),
      },
      {
        id: 'bi-neg-visitor',
        title: 'Office Badge and Guest Escort Procedure',
        text: [
          '# Office Badge and Guest Escort Procedure',
          '',
          '## Section 1: Lobby Check-In',
          'External visitors must register at reception and wear temporary lanyards while escorted inside engineering floors.',
        ].join('\n'),
      },
      {
        id: 'bi-security-v2',
        title: 'Production Security Standard v2',
        text: [
          '# Production Security Standard v2',
          '',
          '## Section 3: Production Key Rotation',
          'All production signing keys rotate every 90 days via hardware security modules with dual-operator approval.',
          '',
          '## Section 5: Backup Retention',
          'Under active v2 controls, immutable backups are retained for 30 days in cold object storage with cross-region replication.',
        ].join('\n'),
      },
      {
        id: 'bi-vn-runbook',
        title: 'Sổ Tay Ứng Phó Sự Cố Bảo Mật',
        text: [
          '# Sổ Tay Ứng Phó Sự Cố Bảo Mật',
          '',
          '## Trang 3 — Quy trình xoay vòng khóa khẩn cấp',
          'Khi phát hiện khóa production có dấu hiệu rò rỉ, kỹ sư trực phải thu hồi khóa bị lộ trong vòng 15 phút qua cổng quản trị.',
          'Sau khi thu hồi, đội vận hành tạo khóa mới theo chuẩn Production Security Standard v2.',
        ].join('\n'),
      },
      {
        id: 'bi-vendor-checklist',
        title: 'Vendor Onboarding Compliance Checklist (EN/VI)',
        text: [
          '# Vendor Onboarding Compliance Checklist (EN/VI)',
          '',
          '## Section 2: Data Processing Addendum (Phụ lục xử lý dữ liệu)',
          'Before tenant activation, vendors must submit a current independent audit report and signed Vietnamese privacy notice.',
          'Nhà cung cấp xử lý dữ liệu người dùng tại Việt Nam phải đính kèm bản cam kết lưu trữ log truy cập tối thiểu 12 tháng.',
        ].join('\n'),
      },
      {
        id: 'bi-retention-log',
        title: 'Quarterly Resilience and Restore Drill Log',
        text: [
          '# Quarterly Resilience and Restore Drill Log',
          '',
          '## Page 2 — Snapshot Restore Drill',
          'The Q3 cold-storage recovery exercise verified v2 immutable snapshots: the restore drill completed in 18 minutes with zero data loss.',
        ].join('\n'),
      },
    ],
    cases: [
      {
        question:
          'Under the active v2 standard, how long are immutable production backups retained?',
        expected: ['bi-security-v2'],
        evidence:
          'immutable backups are retained for 30 days in cold object storage',
      },
      {
        question:
          'What is the production key rotation interval and the Vietnamese emergency key revocation SLA?',
        expected: ['bi-security-v2', 'bi-vn-runbook'],
        evidence: 'thu hồi khóa bị lộ trong vòng 15 phút qua cổng quản trị',
      },
      {
        question:
          'In the Page 2 snapshot restore drill log, how quickly did the recovery exercise finish?',
        expected: ['bi-retention-log'],
        evidence: 'restore drill completed in 18 minutes with zero data loss',
      },
      {
        question:
          'Hồ sơ tuân thủ khi onboarding nhà cung cấp mới yêu cầu tài liệu gì và khóa ký production xoay vòng chu kỳ bao lâu?',
        expected: ['bi-vendor-checklist', 'bi-security-v2'],
        evidence:
          'vendors must submit a current independent audit report and signed Vietnamese privacy notice',
      },
      {
        question:
          'What is the monthly parking reimbursement limit for contractors at the Hanoi satellite office?',
        expected: [],
      },
    ],
  },
];
