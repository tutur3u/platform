/** Settings, AI models and keys. */
export const en = {
  'aiModels.loading': 'Looking for your models…',
  'aiModels.defaults': 'Which model does what',
  'aiModels.first': 'New chats',
  'aiModels.notReady':
    'This model isn’t ready now. Until it is, Chat takes one on this Mac, or none.',
  'aiModels.automatic': 'Automatic, on this Mac',
  'aiModels.isOff': 'AI is turned off in Lumen',
  'aiModels.isOffHint':
    'So Chat uses no model. Turning it on starts nothing by itself.',
  'aiModels.turnOn': 'Turn on',
  'aiModels.at.device': 'On this Mac',
  'aiModels.at.unsure': 'Maybe not on this Mac',
  'aiModels.at.network': 'On your network',
  'aiModels.at.cloud': 'Cloud',
  'aiModels.suggestions': 'Suggestions',
  'aiModels.connections': 'Connections',
  'aiModels.background': 'Background work',
  'aiModels.keys': 'Keys',
  'aiModels.kept':
    'Your keys are saved on this Mac, protected by Keychain.',
  'aiModels.keptInFile':
    'Lumen stores keys in an unencrypted file on this Mac. Anyone who can read that file can see the keys. You can’t add keys here.',
  'aiModels.keptNever':
    'Saving, changing and removing keys isn’t available in this version. Keys you saved earlier still work. To stop using an old key, cancel it at the service.',
  'aiModels.keptUnclear':
    'No key can be added right now, because it isn’t clear where it would be kept.',
  'aiModels.noKey': 'No key yet',
  'aiModels.noneUsed': 'No key is in use. Choose one of them, or add a key.',
  'aiModels.keySaved': 'Key saved',
  'aiModels.connected': 'Connected',
  'aiModels.connecting': 'Connecting…',
  'aiModels.notConnected':
    'Key saved, but no models came back. Check your connection or the key.',
  'aiModels.loadingKeys': 'Loading your keys…',
  'aiModels.check': 'Check key',
  'aiModels.replace': 'Replace key',
  'aiModels.addAnother': 'Add another key',
  'aiModels.add': 'Add key',
  'aiModels.addFor': 'Add a key for {service}',
  'aiModels.keyName': 'Name of the key',
  'aiModels.keyNumber': 'Key {n}',
  'aiModels.firstKey': 'Default',
  'aiModels.saveName': 'Save',
  'aiModels.cancel': 'Cancel',
  'aiModels.keyActions': 'More for the {service} key',
  'aiModels.use': 'Use this key',
  'aiModels.rename': 'Rename',
  'aiModels.remove': 'Delete key',
  'aiModels.key.gone':
    'It wasn’t found in the keychain. Remove it here and add it again.',
  'aiModels.key.removing':
    'It isn’t used any more, but it isn’t deleted for sure yet. Remove it once more.',
  'aiModels.key.refused':
    'macOS didn’t let Lumen use this key. Add it again, and then use the new one.',
  'aiModels.keyLeft':
    'The old key isn’t used any more, but it isn’t certain that it is deleted. To be safe, cancel it at the service.',
  'aiModels.invalid_key':
    'That doesn’t look like a key. Nothing was saved. Please copy it again.',
  'aiModels.invalid_key_label':
    'Another key of this service has this name, or the name can’t be used. Nothing was changed.',
  'aiModels.key_not_saved':
    'The keychain didn’t save the key. Nothing was changed.',
  'aiModels.key_changed': 'The key was changed meanwhile. Please try again.',
  'aiModels.key_slot_changed':
    'This key was changed or removed meanwhile. Nothing was changed.',
  'aiModels.unknown_key': 'This key isn’t there any more.',
  'aiModels.key_not_set': 'This key isn’t saved, so it can’t be used.',
  'aiModels.key_slots_damaged':
    'The list of your keys can’t be read, so no key is used and none can be changed.',
  'aiModels.keychain_unavailable':
    'The keychain didn’t answer. Unlock your Mac’s keychain and try again.',
  'aiModels.keychain_missing':
    'macOS can’t find your keychain, so nothing was changed. Any keys in it are still there.',
  'aiModels.keychain_unclear':
    'macOS didn’t answer about your keychain, so nothing was changed. Please try again.',
  'aiModels.keychain_off':
    'Lumen doesn’t use the keychain now, so nothing was changed.',
  'aiModels.key_removal_pending':
    'An older key isn’t deleted yet, so nothing was saved. Remove that one first.',
  'aiModels.own_key_unreadable':
    'A key of this library can’t be read. Nothing was changed.',
  'aiModels.keys_refused':
    'No key was asked for, because it wouldn’t go into the keychain for sure.',
  'aiModels.keys_never':
    'This version of the app can’t save or change keys. Nothing was changed.',
  'aiModels.key_place_changed':
    'Nothing was saved: Lumen doesn’t keep keys in the keychain any more.',
  'aiModels.key_maybe_in_file':
    'While the key was being saved, Lumen began to keep keys in a file. The key may be in that file. Remove it here, and cancel it at the service.',
  'aiModels.model_gone':
    'This model isn’t there any more. Nothing was changed.',
  'aiModels.turned_off': 'AI is turned off in Lumen. Turn it on first.',
  'aiModels.not_kept':
    'This Mac couldn’t save your choice. The last one still counts.',
  'aiModels.workspace_deleted':
    'The library that was open isn’t there any more.',
  'aiModels.invalid_request': 'This can’t be done here. Nothing was changed.',
  'aiModels.offline':
    'Lumen isn’t running, so nothing can be shown or changed.',
  'aiModels.other_version':
    'This page doesn’t work with this version of Lumen yet.',
  'aiModels.unknown':
    'It isn’t certain whether that was done. The list shows what is so now.',
  'aiModels.failed': 'That didn’t work. Nothing was changed.',
} as const;

export const vi: Record<keyof typeof en, string> = {
  'aiModels.loading': 'Đang tìm các mô hình của bạn…',
  'aiModels.defaults': 'Mô hình cho từng việc',
  'aiModels.first': 'Cuộc trò chuyện mới',
  'aiModels.notReady':
    'Mô hình này hiện chưa sẵn sàng. Trong lúc đó, Trò chuyện dùng một mô hình trên máy Mac này, hoặc không dùng mô hình nào.',
  'aiModels.automatic': 'Tự động, trên máy Mac này',
  'aiModels.isOff': 'AI đang tắt trong Lumen',
  'aiModels.isOffHint':
    'Vì vậy Trò chuyện không dùng mô hình nào. Khi bật lại, không có việc gì tự chạy.',
  'aiModels.turnOn': 'Bật',
  'aiModels.at.device': 'Trên máy Mac này',
  'aiModels.at.unsure': 'Có thể không ở máy Mac này',
  'aiModels.at.network': 'Trong mạng của bạn',
  'aiModels.at.cloud': 'Đám mây',
  'aiModels.suggestions': 'Gợi ý',
  'aiModels.connections': 'Liên kết',
  'aiModels.background': 'Việc chạy nền',
  'aiModels.keys': 'Khóa',
  'aiModels.kept':
    'Khóa của bạn được lưu trên máy Mac này và được Keychain bảo vệ.',
  'aiModels.keptInFile':
    'Lumen lưu khóa trong một tệp không mã hóa trên máy Mac này. Ai đọc được tệp cũng xem được khóa. Bạn không thể thêm khóa ở đây.',
  'aiModels.keptNever':
    'Phiên bản này chưa có tính năng lưu, thay đổi hoặc gỡ khóa. Các khóa bạn đã lưu trước đây vẫn dùng được. Để ngừng dùng một khóa cũ, hãy hủy khóa đó tại dịch vụ đã cấp.',
  'aiModels.keptUnclear':
    'Hiện chưa thêm được khóa, vì chưa rõ khóa sẽ được giữ ở đâu.',
  'aiModels.noKey': 'Chưa có khóa',
  'aiModels.noneUsed':
    'Chưa có khóa nào được dùng. Hãy chọn một khóa hoặc thêm khóa.',
  'aiModels.keySaved': 'Đã lưu khóa',
  'aiModels.connected': 'Đã kết nối',
  'aiModels.connecting': 'Đang kết nối…',
  'aiModels.notConnected':
    'Đã lưu khóa nhưng chưa nhận được mô hình nào. Hãy kiểm tra kết nối hoặc khóa.',
  'aiModels.loadingKeys': 'Đang tải danh sách khóa…',
  'aiModels.check': 'Kiểm tra khóa',
  'aiModels.replace': 'Thay khóa',
  'aiModels.addAnother': 'Thêm một khóa khác',
  'aiModels.add': 'Thêm khóa',
  'aiModels.addFor': 'Thêm khóa cho {service}',
  'aiModels.keyName': 'Tên của khóa',
  'aiModels.keyNumber': 'Khóa {n}',
  'aiModels.firstKey': 'Mặc định',
  'aiModels.saveName': 'Lưu',
  'aiModels.cancel': 'Hủy',
  'aiModels.keyActions': 'Thao tác khác cho khóa {service}',
  'aiModels.use': 'Dùng khóa này',
  'aiModels.rename': 'Đổi tên',
  'aiModels.remove': 'Xóa khóa',
  'aiModels.key.gone':
    'Không tìm thấy khóa này trong chuỗi khóa. Hãy gỡ ở đây rồi thêm lại.',
  'aiModels.key.removing':
    'Khóa không còn được dùng, nhưng chưa chắc đã bị xóa. Hãy gỡ thêm một lần nữa.',
  'aiModels.key.refused':
    'macOS chưa cho Lumen dùng khóa này. Hãy thêm lại khóa, rồi dùng khóa mới.',
  'aiModels.keyLeft':
    'Khóa cũ không còn được dùng, nhưng chưa chắc đã bị xóa. Để an toàn, hãy hủy khóa tại dịch vụ.',
  'aiModels.invalid_key':
    'Nội dung này không giống một khóa. Chưa có gì được lưu. Hãy sao chép lại.',
  'aiModels.invalid_key_label':
    'Một khóa khác của dịch vụ này đã có tên đó, hoặc tên này không dùng được. Chưa có gì thay đổi.',
  'aiModels.key_not_saved':
    'Chuỗi khóa chưa lưu được khóa. Chưa có gì thay đổi.',
  'aiModels.key_changed': 'Khóa vừa bị thay đổi. Hãy thử lại.',
  'aiModels.key_slot_changed':
    'Khóa này vừa bị thay đổi hoặc gỡ. Chưa có gì thay đổi thêm.',
  'aiModels.unknown_key': 'Khóa này không còn nữa.',
  'aiModels.key_not_set': 'Khóa này chưa được lưu nên không dùng được.',
  'aiModels.key_slots_damaged':
    'Không đọc được danh sách khóa của bạn, nên không khóa nào được dùng và chưa thay đổi được khóa nào.',
  'aiModels.keychain_unavailable':
    'Chuỗi khóa không trả lời. Hãy mở khóa chuỗi khóa của máy Mac rồi thử lại.',
  'aiModels.keychain_missing':
    'macOS không tìm thấy chuỗi khóa của bạn, nên chưa có gì thay đổi. Các khóa trong đó vẫn còn.',
  'aiModels.keychain_unclear':
    'macOS chưa trả lời về chuỗi khóa của bạn, nên chưa có gì thay đổi. Vui lòng thử lại.',
  'aiModels.keychain_off':
    'Lumen hiện không dùng chuỗi khóa, nên chưa có gì thay đổi.',
  'aiModels.key_removal_pending':
    'Một khóa cũ chưa được xóa, nên chưa có gì được lưu. Hãy gỡ khóa đó trước.',
  'aiModels.own_key_unreadable':
    'Không đọc được một khóa của thư viện này. Chưa có gì thay đổi.',
  'aiModels.keys_refused':
    'Ứng dụng chưa hỏi khóa, vì chưa chắc khóa sẽ được lưu vào chuỗi khóa.',
  'aiModels.keys_never':
    'Phiên bản này của ứng dụng chưa lưu hay thay đổi được khóa. Chưa có gì thay đổi.',
  'aiModels.key_place_changed':
    'Chưa có gì được lưu: Lumen không còn giữ khóa trong chuỗi khóa.',
  'aiModels.key_maybe_in_file':
    'Trong lúc lưu khóa, Lumen bắt đầu giữ khóa trong một tệp. Khóa có thể nằm trong tệp đó. Hãy gỡ khóa ở đây và hủy khóa tại dịch vụ.',
  'aiModels.model_gone': 'Mô hình này không còn nữa. Chưa có gì thay đổi.',
  'aiModels.turned_off': 'AI đang tắt trong Lumen. Hãy bật lại trước.',
  'aiModels.not_kept':
    'Máy Mac này chưa lưu được lựa chọn của bạn. Lựa chọn trước vẫn được dùng.',
  'aiModels.workspace_deleted': 'Thư viện đang mở không còn nữa.',
  'aiModels.invalid_request':
    'Không làm được việc này ở đây. Chưa có gì thay đổi.',
  'aiModels.offline': 'Lumen chưa chạy nên chưa xem hoặc thay đổi được gì.',
  'aiModels.other_version': 'Trang này chưa dùng được với phiên bản Lumen này.',
  'aiModels.unknown':
    'Chưa chắc việc đó đã xong. Danh sách cho thấy tình trạng hiện tại.',
  'aiModels.failed': 'Chưa làm được. Chưa có gì thay đổi.',
};
