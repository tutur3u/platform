import type { HabitTemplateTexts } from '../habit-templates';

export const viHabitTemplates: HabitTemplateTexts = {
  templates: {
    body_weight: { name: 'Cân nặng', description: 'Mỗi ngày một lần' },
    workout_session: {
      name: 'Buổi tập',
      description: 'Bài tập với số hiệp, số lần và mức tạ',
    },
    strength_lift: {
      name: 'Tập tạ',
      description: 'Các bài tạ chính, 4 lần mỗi tuần',
    },
    push_ups: { name: 'Hít đất', description: '100 lần mỗi ngày' },
    pull_ups: { name: 'Hít xà', description: '20 lần mỗi ngày' },
    steps: { name: 'Số bước chân', description: '6.000 bước mỗi ngày' },
    water: { name: 'Uống nước', description: '8 ly mỗi ngày' },
    sleep: { name: 'Giấc ngủ', description: '8 giờ mỗi đêm' },
    stretching: { name: 'Giãn cơ', description: 'Mỗi ngày một lần' },
    meditation: { name: 'Thiền', description: 'Mỗi ngày một lần' },
    sauna: { name: 'Xông hơi', description: '3 lần mỗi tuần' },
    medication: { name: 'Uống thuốc', description: 'Mỗi ngày một lần' },
    no_social_media: {
      name: 'Không dùng mạng xã hội',
      description: 'Mỗi ngày một lần',
    },
    custom: { name: 'Thói quen khác', description: 'Tự thiết lập' },
  },
  fields: {
    Note: 'Ghi chú',
    Done: 'Hoàn thành',
    Weight: 'Cân nặng',
    Session: 'Buổi tập',
    'Total sets': 'Tổng số hiệp',
    'Total reps': 'Tổng số lần',
    'Total volume': 'Tổng khối lượng',
    Value: 'Giá trị',
  },
  units: {
    glass: 'ly',
    hours: 'giờ',
  },
};
