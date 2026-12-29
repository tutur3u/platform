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
    'Chat, Records, Graph and Memory show the project that is in use.',
  'lumenRows.datasets.line':
    'These are the datasets of “{project}”. Creating and changing them isn’t possible here yet.',
  'lumenRows.data.line':
    'These are the backups of “{project}”. They hold its data, but not the files you added. Making a backup, importing and exporting aren’t possible here yet.',
  'lumenRows.history.line':
    'This is what changed in “{project}”. Creating, renaming and moving projects is noted in the history of your first project. This record can’t be changed or deleted here.',
  'lumenRows.profile.line':
    'This is your profile in “{project}”. Changing it isn’t possible here yet.',
  'lumenRows.opens': 'In use',
  'lumenRows.project.new': 'New project',
  'lumenRows.project.newIn': 'New project in {workspace}',
  'lumenRows.project.name': 'Project name',
  'lumenRows.project.example': 'For example, Garden',
  'lumenRows.project.create': 'Create',
  'lumenRows.project.save': 'Save name',
  'lumenRows.project.open': 'Open',
  'lumenRows.project.openOne': 'Open {name}',
  'lumenRows.project.actions': 'Actions for {name}',
  'lumenRows.project.rename': 'Rename',
  'lumenRows.project.delete': 'Delete…',
  'lumenRows.project.deleted': 'Deleted projects',
  'lumenRows.project.until': 'From {workspace}. Can be restored at least until {date}.',
  'lumenRows.project.always': 'From {workspace}. Can be restored at any time.',
  'lumenRows.project.restore': 'Restore',
  'lumenRows.project.restoreOne': 'Restore {name}',
  'lumenRows.done.created': 'The project was created.',
  'lumenRows.done.renamed': 'The project was renamed.',
  'lumenRows.done.opened': 'The project is open now.',
  'lumenRows.done.deleted':
    'The project was deleted. You can restore it below.',
  'lumenRows.done.restored': 'The project was restored.',
  'lumenRows.sample': 'Sample',
  'lumenRows.noProjects': 'No projects yet.',
  'lumenRows.noDatasets': 'No datasets yet.',
  'lumenRows.records': 'Records: {n}',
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
  'lumenRows.what.project-renamed': 'Project or workspace renamed',
  'lumenRows.what.project-deleted': 'Project or workspace deleted',
  'lumenRows.what.project-restored': 'Project restored',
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
    'The project that was in use isn’t there any more. Open another one under Projects.',
  'lumenRows.code.failed': 'This couldn’t be loaded. Try again.',
  'lumenRows.change.failed': 'That didn’t work. Try again.',
  'lumenRows.change.busy':
    'Another change is still running. Try again in a moment.',
  'lumenRows.change.workspace_invalid_name':
    'This name can’t be used. Choose one with 1 to 72 characters, without passwords or keys.',
  'lumenRows.change.workspace_duplicate':
    'This workspace already has a project with this name. Choose another name.',
  'lumenRows.change.workspace_missing':
    'This project isn’t in the list any more. Nothing was changed.',
  'lumenRows.change.workspace_last':
    'This is your only project, so it can’t be deleted. Create another one first.',
  'lumenRows.change.limit_reached':
    'You have the most projects there can be. Delete one before you add another.',
  'lumenRows.change.project_changed':
    'The project changed while you were asked, so it was not deleted. Look at it and try again.',
  'lumenRows.change.project_unavailable':
    'This project’s files are missing or can’t be opened now, so it wasn’t opened.',
  'lumenRows.change.unsaved':
    'Something you typed couldn’t be saved, so this project was left as it is. Go back to the app, copy your text and try again.',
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
    'Trò chuyện, Bản ghi, Đồ thị và Ghi nhớ hiển thị dự án đang dùng.',
  'lumenRows.datasets.line':
    'Đây là các bộ dữ liệu của “{project}”. Hiện chưa thể tạo hoặc thay đổi chúng tại đây.',
  'lumenRows.data.line':
    'Đây là các bản sao lưu của “{project}”. Chúng chứa dữ liệu của dự án, nhưng không có các tệp bạn đã thêm. Hiện chưa thể tạo bản sao lưu, nhập hoặc xuất dữ liệu tại đây.',
  'lumenRows.history.line':
    'Đây là những thay đổi trong “{project}”. Việc tạo, đổi tên và di chuyển dự án được ghi trong lịch sử của dự án đầu tiên. Không thể sửa hoặc xóa lịch sử này tại đây.',
  'lumenRows.profile.line':
    'Đây là hồ sơ của bạn trong “{project}”. Hiện chưa thể thay đổi hồ sơ tại đây.',
  'lumenRows.opens': 'Đang dùng',
  'lumenRows.project.new': 'Dự án mới',
  'lumenRows.project.newIn': 'Dự án mới trong {workspace}',
  'lumenRows.project.name': 'Tên dự án',
  'lumenRows.project.example': 'Ví dụ: Khu vườn',
  'lumenRows.project.create': 'Tạo',
  'lumenRows.project.save': 'Lưu tên',
  'lumenRows.project.open': 'Mở',
  'lumenRows.project.openOne': 'Mở {name}',
  'lumenRows.project.actions': 'Thao tác với {name}',
  'lumenRows.project.rename': 'Đổi tên',
  'lumenRows.project.delete': 'Xóa…',
  'lumenRows.project.deleted': 'Dự án đã xóa',
  'lumenRows.project.until':
    'Từ {workspace}. Có thể khôi phục ít nhất đến {date}.',
  'lumenRows.project.always':
    'Từ {workspace}. Có thể khôi phục bất cứ lúc nào.',
  'lumenRows.project.restore': 'Khôi phục',
  'lumenRows.project.restoreOne': 'Khôi phục {name}',
  'lumenRows.done.created': 'Đã tạo dự án.',
  'lumenRows.done.renamed': 'Đã đổi tên dự án.',
  'lumenRows.done.opened': 'Dự án đã được mở.',
  'lumenRows.done.deleted':
    'Đã xóa dự án. Bạn có thể khôi phục dự án bên dưới.',
  'lumenRows.done.restored': 'Đã khôi phục dự án.',
  'lumenRows.sample': 'Mẫu',
  'lumenRows.noProjects': 'Chưa có dự án nào.',
  'lumenRows.noDatasets': 'Chưa có bộ dữ liệu nào.',
  'lumenRows.records': 'Số bản ghi: {n}',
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
  'lumenRows.what.project-renamed': 'Đã đổi tên dự án hoặc không gian làm việc',
  'lumenRows.what.project-deleted': 'Đã xóa dự án hoặc không gian làm việc',
  'lumenRows.what.project-restored': 'Đã khôi phục dự án',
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
  'lumenRows.code.workspace_deleted':
    'Dự án đang dùng không còn nữa. Hãy mở một dự án khác trong mục Dự án.',
  'lumenRows.code.failed': 'Không tải được. Hãy thử lại.',
  'lumenRows.change.failed': 'Chưa thực hiện được. Hãy thử lại.',
  'lumenRows.change.busy':
    'Một thay đổi khác vẫn đang chạy. Hãy thử lại sau giây lát.',
  'lumenRows.change.workspace_invalid_name':
    'Không thể dùng tên này. Hãy chọn tên từ 1 đến 72 ký tự, không chứa mật khẩu hoặc khóa.',
  'lumenRows.change.workspace_duplicate':
    'Không gian làm việc này đã có dự án trùng tên. Hãy chọn tên khác.',
  'lumenRows.change.workspace_missing':
    'Dự án này không còn trong danh sách. Chưa có gì thay đổi.',
  'lumenRows.change.workspace_last':
    'Đây là dự án duy nhất nên không thể xóa. Hãy tạo một dự án khác trước.',
  'lumenRows.change.limit_reached':
    'Bạn đã có số dự án tối đa. Hãy xóa một dự án trước khi thêm dự án khác.',
  'lumenRows.change.project_changed':
    'Dự án đã thay đổi trong lúc bạn được hỏi nên chưa bị xóa. Hãy xem lại rồi thử lại.',
  'lumenRows.change.project_unavailable':
    'Các tệp của dự án này bị thiếu hoặc hiện không mở được, nên dự án chưa được mở.',
  'lumenRows.change.unsaved':
    'Có nội dung bạn đã nhập nhưng chưa lưu được nên dự án được giữ nguyên. Hãy quay lại ứng dụng, sao chép nội dung đó rồi thử lại.',
};
