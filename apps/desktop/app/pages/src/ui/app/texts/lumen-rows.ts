/** Settings, the pages for what Tuturuuu keeps: projects, datasets, backups, history and the profile. */
export const en = {
  'place.projects': 'Projects',
  'place.words.projects': 'project workspace library lumen',
  'place.datasets': 'Datasets',
  'place.words.datasets': 'dataset fields records lumen',
  'place.history': 'History',
  'place.words.history': 'history changes log audit lumen',
  'place.profile': 'My profile',
  'place.words.profile': 'profile me name role goals preferences lumen',
  'lumenRows.loading': 'Loading…',
  'lumenRows.projects.line':
    'You can see your projects here. Creating and changing them isn’t possible here yet.',
  'lumenRows.datasets.line':
    'These are the datasets of “{project}”. Creating and changing them isn’t possible here yet.',
  'lumenRows.data.line':
    'These are the backups of “{project}”. They hold its data, but not the files you added. Importing and restoring aren’t possible here yet.',
  'lumenRows.history.line':
    'This is what changed in “{project}”. Creating, renaming and moving projects is noted in the history of your first project. This record can’t be changed or deleted here.',
  'lumenRows.profile.line':
    'This is your profile in “{project}”. Changing it isn’t possible here yet.',
  'lumenRows.opens': 'Opens with Tuturuuu',
  'lumenRows.sample': 'Sample',
  'lumenRows.noProjects': 'No projects yet.',
  'lumenRows.noDatasets': 'No datasets yet.',
  'lumenRows.records': 'Records: {n}',
  'lumenRows.thisProject': 'This project',
  'lumenRows.addFiles': 'Add files',
  'lumenRows.addFiles.hint':
    'Tuturuuu keeps a copy in this project, in the dataset “Library”.',
  'lumenRows.addFiles.do': 'Choose Files',
  'lumenRows.addFiles.done': 'The files are added.',
  'lumenRows.export': 'Export',
  'lumenRows.export.hint':
    'Saves the records of this project as a file, without chats and original files.',
  'lumenRows.export.do': 'Export',
  'lumenRows.export.done': 'The file is saved.',
  'lumenRows.exportAll': 'Export everything',
  'lumenRows.exportAll.hint':
    'Saves the records of this project, the original files and the text read from them as one TAR file.',
  'lumenRows.exportAll.do': 'Export All',
  'lumenRows.exportAll.done': 'The file is saved.',
  'lumenRows.backup': 'Backup',
  'lumenRows.backup.hint':
    'Keeps a copy of this project on this Mac, without original files and Planner. The five newest copies are kept.',
  'lumenRows.backup.do': 'Back Up Now',
  'lumenRows.backup.done': 'The backup is made.',
  'lumenRows.backups': 'Backups',
  'lumenRows.noBackups': 'No backups yet.',
  'lumenRows.keeps': 'How long things are kept',
  'lumenRows.keep.logs': 'Technical logs',
  'lumenRows.keep.usage': 'Usage',
  'lumenRows.keep.analytics': 'Analytics',
  'lumenRows.keep.audit': 'Record of changes',
  'lumenRows.keep.versions': 'Versions',
  'lumenRows.keep.snapshots': 'Snapshots',
  'lumenRows.keep.chat': 'Chats',
  'lumenRows.keep.media': 'Media',
  'lumenRows.days': '{n} days',
  'lumenRows.forever': 'Always',
  'lumenRows.changes': 'Changes',
  'lumenRows.noChanges': 'No changes yet.',
  'lumenRows.newest': 'Only the newest changes are shown.',
  'lumenRows.by.user': 'You',
  'lumenRows.by.model': 'AI',
  'lumenRows.by.import': 'Import',
  'lumenRows.by.system': 'Tuturuuu',
  'lumenRows.what.project-added': 'Project created',
  'lumenRows.what.dataset-added': 'Dataset created',
  'lumenRows.what.logs-cleared': 'Logs cleared',
  'lumenRows.what.backup-created': 'Backup created',
  'lumenRows.what.profile-updated': 'Profile updated',
  'lumenRows.what.other': 'Other change',
  'lumenRows.notDone': 'Not done',
  'lumenRows.notKnown': 'Result not known',
  'lumenRows.change.unknown':
    'It isn’t clear whether that worked. Look at the list before you try again.',
  'lumenRows.complete': 'Filled in: {n}%',
  'lumenRows.me.name': 'Name',
  'lumenRows.me.role': 'Role',
  'lumenRows.me.about': 'About',
  'lumenRows.me.goals': 'Goals',
  'lumenRows.me.focus': 'Focus',
  'lumenRows.me.people': 'People',
  'lumenRows.me.preferences': 'Preferences',
  'lumenRows.me.empty': 'Not filled in',
  'lumenRows.code.not_running': 'Tuturuuu couldn’t load this data. Try again.',
  'lumenRows.code.offline':
    'Tuturuuu isn’t ready, so nothing can be shown right now. It may still be starting or copying your data. Try again in a moment.',
  'lumenRows.code.other_version':
    'This page doesn’t work with this version of Tuturuuu yet.',
  'lumenRows.code.workspace_deleted':
    'The project that Tuturuuu opens with isn’t there any more.',
  'lumenRows.code.failed': 'This couldn’t be loaded. Try again.',
  'lumenRows.change.failed': 'That didn’t work. Try again.',
  'lumenRows.change.disk_full':
    'There isn’t enough space there. Nothing was saved. Free up some space, then try again.',
  'lumenRows.change.not_saved':
    'The file couldn’t be saved there, so nothing was saved. Choose another place.',
  'lumenRows.change.wrong_ending':
    'The name has to end in .json. Nothing was saved. Try again.',
  'lumenRows.change.wrong_ending_tar':
    'The name has to end in .tar. Nothing was saved. Try again.',
  'lumenRows.change.not_exported':
    'The export didn’t finish, so nothing was saved. Try again.',
  'lumenRows.change.nothingSaved': 'Nothing was saved.',
  'lumenRows.change.too_large':
    'This project is too large to export. Nothing was saved.',
  'lumenRows.change.too_many':
    'You can add up to 50 files at a time. Nothing was added.',
  'lumenRows.change.changed':
    'The backups have changed meanwhile, so nothing was done. Look at the list, then try again.',
  'lumenRows.change.timeout':
    'That took too long, so it was stopped. Nothing was changed. Try again.',
  'lumenRows.change.unprotected':
    'Tuturuuu couldn’t check its own files, so nothing was changed. Restart it, then try again.',
} as const;

export const vi: Record<keyof typeof en, string> = {
  'place.projects': 'Dự án',
  'place.words.projects': 'dự án không gian làm việc thư viện lumen',
  'place.datasets': 'Bộ dữ liệu',
  'place.words.datasets': 'bộ dữ liệu trường bản ghi lumen',
  'place.history': 'Lịch sử',
  'place.words.history': 'lịch sử thay đổi nhật ký lumen',
  'place.profile': 'Hồ sơ của tôi',
  'place.words.profile': 'hồ sơ tôi tên vai trò mục tiêu sở thích lumen',
  'lumenRows.loading': 'Đang tải…',
  'lumenRows.projects.line':
    'Bạn có thể xem các dự án tại đây. Hiện chưa thể tạo hoặc thay đổi dự án tại đây.',
  'lumenRows.datasets.line':
    'Đây là các bộ dữ liệu của “{project}”. Hiện chưa thể tạo hoặc thay đổi chúng tại đây.',
  'lumenRows.data.line':
    'Đây là các bản sao lưu của “{project}”. Chúng chứa dữ liệu của dự án, nhưng không có các tệp bạn đã thêm. Hiện chưa thể nhập hoặc khôi phục dữ liệu tại đây.',
  'lumenRows.history.line':
    'Đây là những thay đổi trong “{project}”. Việc tạo, đổi tên và di chuyển dự án được ghi trong lịch sử của dự án đầu tiên. Không thể sửa hoặc xóa lịch sử này tại đây.',
  'lumenRows.profile.line':
    'Đây là hồ sơ của bạn trong “{project}”. Hiện chưa thể thay đổi hồ sơ tại đây.',
  'lumenRows.opens': 'Mở cùng Tuturuuu',
  'lumenRows.sample': 'Mẫu',
  'lumenRows.noProjects': 'Chưa có dự án nào.',
  'lumenRows.noDatasets': 'Chưa có bộ dữ liệu nào.',
  'lumenRows.records': 'Số bản ghi: {n}',
  'lumenRows.thisProject': 'Dự án này',
  'lumenRows.addFiles': 'Thêm tệp',
  'lumenRows.addFiles.hint':
    'Tuturuuu giữ một bản sao trong dự án này, ở bộ dữ liệu “Library”.',
  'lumenRows.addFiles.do': 'Chọn tệp',
  'lumenRows.addFiles.done': 'Đã thêm các tệp.',
  'lumenRows.export': 'Xuất dữ liệu',
  'lumenRows.export.hint':
    'Lưu các bản ghi của dự án này thành một tệp, không có cuộc trò chuyện và tệp gốc.',
  'lumenRows.export.do': 'Xuất',
  'lumenRows.export.done': 'Đã lưu tệp.',
  'lumenRows.exportAll': 'Xuất toàn bộ',
  'lumenRows.exportAll.hint':
    'Lưu các bản ghi của dự án này, tệp gốc và phần chữ đọc được từ các tệp đó thành một tệp TAR.',
  'lumenRows.exportAll.do': 'Xuất toàn bộ',
  'lumenRows.exportAll.done': 'Đã lưu tệp.',
  'lumenRows.backup': 'Sao lưu',
  'lumenRows.backup.hint':
    'Giữ một bản sao của dự án này trên máy Mac này, không có tệp gốc và Lịch trình. Năm bản mới nhất được giữ lại.',
  'lumenRows.backup.do': 'Sao lưu ngay',
  'lumenRows.backup.done': 'Đã tạo bản sao lưu.',
  'lumenRows.backups': 'Bản sao lưu',
  'lumenRows.noBackups': 'Chưa có bản sao lưu nào.',
  'lumenRows.keeps': 'Thời gian lưu giữ',
  'lumenRows.keep.logs': 'Nhật ký kỹ thuật',
  'lumenRows.keep.usage': 'Mức sử dụng',
  'lumenRows.keep.analytics': 'Số liệu phân tích',
  'lumenRows.keep.audit': 'Lịch sử thay đổi',
  'lumenRows.keep.versions': 'Phiên bản',
  'lumenRows.keep.snapshots': 'Ảnh chụp dữ liệu',
  'lumenRows.keep.chat': 'Trò chuyện',
  'lumenRows.keep.media': 'Tệp đa phương tiện',
  'lumenRows.days': '{n} ngày',
  'lumenRows.forever': 'Luôn giữ',
  'lumenRows.changes': 'Thay đổi',
  'lumenRows.noChanges': 'Chưa có thay đổi nào.',
  'lumenRows.newest': 'Chỉ hiển thị những thay đổi mới nhất.',
  'lumenRows.by.user': 'Bạn',
  'lumenRows.by.model': 'AI',
  'lumenRows.by.import': 'Nhập dữ liệu',
  'lumenRows.by.system': 'Tuturuuu',
  'lumenRows.what.project-added': 'Đã tạo dự án',
  'lumenRows.what.dataset-added': 'Đã tạo tập dữ liệu',
  'lumenRows.what.logs-cleared': 'Đã xóa nhật ký',
  'lumenRows.what.backup-created': 'Đã tạo bản sao lưu',
  'lumenRows.what.profile-updated': 'Đã cập nhật hồ sơ',
  'lumenRows.what.other': 'Thay đổi khác',
  'lumenRows.notDone': 'Không thực hiện được',
  'lumenRows.notKnown': 'Không rõ kết quả',
  'lumenRows.change.unknown':
    'Chưa rõ thao tác đã thành công hay chưa. Hãy xem lại danh sách trước khi thử lại.',
  'lumenRows.complete': 'Đã điền: {n}%',
  'lumenRows.me.name': 'Tên',
  'lumenRows.me.role': 'Vai trò',
  'lumenRows.me.about': 'Giới thiệu',
  'lumenRows.me.goals': 'Mục tiêu',
  'lumenRows.me.focus': 'Trọng tâm',
  'lumenRows.me.people': 'Mọi người',
  'lumenRows.me.preferences': 'Sở thích',
  'lumenRows.me.empty': 'Chưa điền',
  'lumenRows.code.not_running':
    'Tuturuuu không tải được dữ liệu này. Hãy thử lại.',
  'lumenRows.code.offline':
    'Tuturuuu chưa sẵn sàng nên hiện chưa thể hiển thị gì. Có thể Tuturuuu đang khởi động hoặc đang sao chép dữ liệu của bạn. Hãy thử lại sau giây lát.',
  'lumenRows.code.other_version':
    'Trang này chưa dùng được với phiên bản Tuturuuu này.',
  'lumenRows.code.workspace_deleted': 'Dự án mở cùng Tuturuuu không còn nữa.',
  'lumenRows.code.failed': 'Không tải được. Hãy thử lại.',
  'lumenRows.change.failed': 'Chưa thực hiện được. Hãy thử lại.',
  'lumenRows.change.disk_full':
    'Nơi đó không đủ dung lượng nên chưa lưu gì. Hãy giải phóng dung lượng rồi thử lại.',
  'lumenRows.change.not_saved':
    'Không lưu được tệp ở nơi đó nên chưa lưu gì. Hãy chọn nơi khác.',
  'lumenRows.change.wrong_ending':
    'Tên phải kết thúc bằng .json. Chưa lưu gì. Hãy thử lại.',
  'lumenRows.change.wrong_ending_tar':
    'Tên phải kết thúc bằng .tar. Chưa lưu gì. Hãy thử lại.',
  'lumenRows.change.not_exported':
    'Chưa xuất xong nên chưa lưu gì. Hãy thử lại.',
  'lumenRows.change.nothingSaved': 'Chưa lưu gì.',
  'lumenRows.change.too_large':
    'Dự án này quá lớn để xuất. Chưa lưu gì.',
  'lumenRows.change.too_many':
    'Mỗi lần có thể thêm tối đa 50 tệp. Chưa thêm tệp nào.',
  'lumenRows.change.changed':
    'Các bản sao lưu đã thay đổi trong lúc đó nên chưa làm gì. Hãy xem danh sách rồi thử lại.',
  'lumenRows.change.timeout':
    'Việc này mất quá nhiều thời gian nên đã dừng. Chưa có gì thay đổi. Hãy thử lại.',
  'lumenRows.change.unprotected':
    'Tuturuuu không kiểm tra được các tệp của mình nên chưa thay đổi gì. Hãy khởi động lại rồi thử lại.',
};
