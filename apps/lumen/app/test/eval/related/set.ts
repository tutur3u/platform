/** Invented records and questions in English and Vietnamese, for comparing models that find related records. */
export type Row = [string, string, Record<string, unknown>];
const C = 'default-contacts', E = 'default-events', T = 'default-tasks', N = 'default-notes';
export const rows: Row[] = [
  ['c1', C, { name: 'Orla Fenwick', organisation: 'Clayhouse', note: 'Runs a pottery studio by the harbour. Teaches wheel throwing.' }],
  ['c2', C, { name: 'Rufus Adeyemi', organisation: 'Canal Wheels', note: 'Repairs and rents bicycles near the canal.' }],
  ['c3', C, { name: 'Lê Thu Hà', organisation: 'Phòng khám Sao Mai', note: 'Bác sĩ nha khoa, nhận khám cả ngày thứ bảy.' }],
  ['c4', C, { name: 'Tobias Lindqvist', organisation: 'Lindqvist Law', note: 'Reviewed the lease for our flat.' }],
  ['c5', C, { name: 'Mei Tanaka', organisation: 'Paws and Tails', note: 'Vet who looked after our dog last spring.' }],
  ['c6', C, { name: 'Nguyễn Văn Bình', organisation: 'Xưởng mộc An Phú', note: 'Thợ mộc, đóng kệ sách và tủ bếp theo yêu cầu.' }],
  ['c7', C, { name: 'Greta Holm', organisation: 'Northlight', note: 'Wedding photographer, also does product pictures.' }],
  ['c8', C, { name: 'Samir Haddad', organisation: 'Olive Table', note: 'Caters for up to 80 guests, good with vegetarian menus.' }],
  ['c9', C, { name: 'Phạm Quỳnh', organisation: 'Trường Hoa Sen', note: 'Cô giáo chủ nhiệm lớp 3 của con.' }],
  ['c10', C, { name: 'Ivo Petrov', organisation: 'Petrov Heating', note: 'Fixed the boiler in January. Answers quickly.' }],
  ['c11', C, { name: 'Aisha Bello', organisation: 'Ledger and Co', note: 'Accountant. Files our yearly tax return.' }],
  ['c12', C, { name: 'Jonas Weber', organisation: 'Self-employed', note: 'Plays cello, gives lessons to adults.' }],
  ['e1', E, { title: 'Swimming lesson', start_date: '2027-02-03', end_date: '2027-02-03', details: 'Riverside pool. Bring goggles' }],
  ['e2', E, { title: 'Họp phụ huynh', start_date: '2027-02-10', end_date: '2027-02-10', details: 'Trường Hoa Sen. Mang theo sổ liên lạc' }],
  ['e3', E, { title: 'Flight to Lisbon', start_date: '2027-03-12', end_date: '2027-03-12', details: 'Terminal 2. Check in online the day before' }],
  ['e4', E, { title: 'Dentist', start_date: '2027-02-20', end_date: '2027-02-20', details: 'Sao Mai. Cleaning and check of the old filling' }],
  ['e5', E, { title: 'Choir concert', start_date: '2027-04-02', end_date: '2027-04-02', details: 'St Anne church. Doors open at seven' }],
  ['e6', E, { title: 'Tiệc sinh nhật bà ngoại', start_date: '2027-05-08', end_date: '2027-05-08', details: 'Nhà hàng Bến Xưa. Đặt bàn cho 20 người' }],
  ['e7', E, { title: 'Quarterly budget review', start_date: '2027-03-30', end_date: '2027-03-30', details: 'Room 4. Present spending against plan' }],
  ['e8', E, { title: 'Car inspection', start_date: '2027-02-15', end_date: '2027-02-15', details: 'Harbour garage. Needs the registration paper' }],
  ['e9', E, { title: 'Hiking weekend', start_date: '2027-06-04', end_date: '2027-06-06', details: 'Blue ridge. Sleep in the mountain hut' }],
  ['e10', E, { title: 'Khám sức khỏe tổng quát', start_date: '2027-03-05', end_date: '2027-03-05', details: 'Bệnh viện Đa khoa. Nhịn ăn sáng trước khi lấy máu' }],
  ['t1', T, { title: 'Repair the wooden boat', details: 'Sand the hull and seal the crack' }],
  ['t2', T, { title: 'Buy varnish', details: 'Two tins, for outdoor use' }],
  ['t3', T, { title: 'Đổi mật khẩu wifi', details: 'Khách hôm trước vẫn còn dùng' }],
  ['t4', T, { title: 'Renew passport', details: 'The old one runs out in April' }],
  ['t5', T, { title: 'Book a photographer', details: 'For the anniversary party' }],
  ['t6', T, { title: 'Mua quà cho cô giáo', details: 'Trước ngày 20 tháng 11' }],
  ['t7', T, { title: 'Water the tomato plants', details: 'Every second evening in summer' }],
  ['t8', T, { title: 'Cancel the gym membership', details: 'One month notice in writing' }],
  ['t9', T, { title: 'Sửa vòi nước rò rỉ', details: 'Vòi trong bếp nhỏ giọt cả đêm' }],
  ['t10', T, { title: 'Back up the family photos', details: 'Copy them to the second drive' }],
  ['n1', N, { title: 'Sourdough', body: 'Feed the starter twice. 75% water, bake at 240 degrees with steam for the first 20 minutes.' }],
  ['n2', N, { title: 'Reading list', body: 'A history of maps, a novel set in Hanoi, and the book on bird migration.' }],
  ['n3', N, { title: 'Công thức phở', body: 'Ninh xương bò tám tiếng với gừng nướng, hồi và quế. Nêm nước mắm sau cùng.' }],
  ['n4', N, { title: 'Router', body: 'The box in the hall must be restarted when the lights blink orange.' }],
  ['n5', N, { title: 'Lease', body: 'Three months notice. The deposit comes back within six weeks after moving out.' }],
  ['n6', N, { title: 'Garden plan', body: 'Beans along the fence, tomatoes by the south wall, mint only in pots.' }],
  ['n7', N, { title: 'Triệu chứng dị ứng', body: 'Hắt hơi và ngứa mắt khi có phấn hoa, đỡ hơn sau khi uống thuốc buổi tối.' }],
  ['n8', N, { title: 'Marathon training', body: 'Long run on Sunday, rest on Monday, intervals on Wednesday.' }],
  ['n9', N, { title: 'Boiler', body: 'Pressure should stay between 1 and 1.5 bar. Top up with the valve below.' }],
  ['n10', N, { title: 'Ý tưởng du lịch', body: 'Đi thuyền trên vịnh, ngủ một đêm ở làng chài, tránh tháng mưa bão.' }],
];
/** Each question with the records that answer it. */
export const questions: [string, string[]][] = [
  ['Who can help me make a clay bowl?', ['c1']], ['Where do I get my bike fixed?', ['c2']], ['Răng tôi đau, gọi cho ai?', ['c3']],
  ['Which lawyer read our rental contract?', ['c4']], ['Our puppy is ill, who treated the dog before?', ['c5']], ['Ai đóng được tủ gỗ cho nhà bếp?', ['c6']],
  ['Who takes pictures at weddings?', ['c7']], ['Someone to cook for a big party', ['c8']], ['Who is my child\'s teacher?', ['c9']],
  ['The heating is broken, who do I call?', ['c10', 'n9']], ['Who does our taxes?', ['c11']], ['I want to learn a string instrument', ['c12']],
  ['When do I fly to Portugal?', ['e3']], ['Khi nào tôi phải gặp giáo viên ở trường?', ['e2']], ['When does singing take place in the church?', ['e5']],
  ['When is grandma\'s birthday dinner?', ['e6']], ['When do we talk about money at work?', ['e7']], ['What do I need for the vehicle check?', ['e8']],
  ['When are we sleeping in the mountains?', ['e9']], ['Tôi có được ăn trước khi xét nghiệm máu không?', ['e10']], ['When is the tooth cleaning?', ['e4']],
  ['When does the kid swim?', ['e1']], ['What has to be done on the ship?', ['t1']], ['Internet password must be changed because of guests', ['t3']],
  ['Which travel document expires soon?', ['t4']], ['Kitchen tap is dripping', ['t9']], ['How do I leave the fitness club?', ['t8']],
  ['Hình ảnh gia đình có được sao lưu chưa?', ['t10']], ['What do I give the teacher as a present?', ['t6']], ['How hot is the oven for bread?', ['n1']],
  ['Nấu nước dùng bò như thế nào?', ['n3']], ['Beef noodle soup recipe', ['n3']], ['The internet box flashes orange', ['n4']],
  ['How long until I get my deposit back?', ['n5']], ['Where should the vegetables grow?', ['n6']], ['What helps against hay fever?', ['n7']],
  ['Which day do I rest from running?', ['n8']], ['What water pressure is right for the heater?', ['n9']], ['Boat trip on the bay', ['n10']],
  ['Which books do I want to read?', ['n2']], ['Tháng nào không nên đi biển?', ['n10']], ['When do I water the vegetables?', ['t7']],
];
// As in a workspace that people use: many more records of the same shape, on other subjects.
const first = ['Ana', 'Ben', 'Chi', 'Dora', 'Emil', 'Fatou', 'Gia', 'Hugo', 'Ines', 'Jude', 'Khoa', 'Lena'];
const jobs = ['Sells insurance', 'Works at the library', 'Neighbour on the third floor', 'Met at the conference', 'Drives a taxi', 'Old school friend', 'Bán hoa ở chợ', 'Đồng nghiệp cũ'];
const meet = ['Team lunch', 'Call with the supplier', 'Yoga', 'Board game evening', 'Đá bóng với bạn', 'Sprint planning', 'Haircut', 'Parcel delivery'];
const todo = ['Send the invoice', 'Reply to the landlord', 'Clean the windows', 'Gọi cho ngân hàng', 'Order printer paper', 'Return the library books', 'Update the slides', 'Đóng tiền điện'];
const text = ['Ideas for the new logo', 'Minutes of the Monday meeting', 'Things to pack', 'Lời bài hát', 'Quotes I like', 'Differences between the two phones', 'Film night suggestions', 'Danh sách bài tập'];
for (let i = 0; i < 48; i += 1) {
  rows.push([`xc${i}`, C, { name: `${first[i % 12]} ${first[(i * 5 + 3) % 12]}son`, organisation: `Company ${i}`, note: jobs[i % 8] }],
    [`xe${i}`, E, { title: `${meet[i % 8]} ${i}`, start_date: '2027-04-10', end_date: '2027-04-10', details: `Room ${i}` }],
    [`xt${i}`, T, { title: `${todo[i % 8]} ${i}`, details: '' }], [`xn${i}`, N, { title: `${text[i % 8]} ${i}`, body: `Part ${i}` }]);
}
