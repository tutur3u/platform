/** Settings, AI models and keys. */
export const en = {
  'aiModels.unavailable': 'Unavailable',
  'aiModels.loading': 'Looking for your models…',
  'aiModels.chat': 'Chat',
  'aiModels.first': 'Model for new chats',
  'aiModels.firstHint': 'You can pick another one in each chat.',
  'aiModels.oneModel':
    'For some services on the internet, this version of the app offers only one model.',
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
  'aiModels.byItself': 'What Lumen does by itself',
  'aiModels.byItselfHint':
    'This has models of its own. Your choice for Chat doesn’t change or stop it.',
  'aiModels.pausedHint':
    'This version of the app has paused all of this. Your choice for Chat doesn’t start it. These are the models it has.',
  'aiModels.suggestions': 'Suggestions',
  'aiModels.connections': 'Connections',
  'aiModels.background': 'Background work',
  'aiModels.jobOff': 'Off',
  'aiModels.noModel': 'No model',
  'aiModels.keys': 'Keys',
  'aiModels.kept':
    'Your keys are in the keychain of this Mac. This page never sees them.',
  'aiModels.keptInFile':
    'Lumen keeps keys in a file on this Mac instead of the keychain, so no key can be added here.',
  'aiModels.keptNever':
    'This version of the app can’t save or change keys. A later version will let you save one.',
  'aiModels.keptUnclear':
    'No key can be added right now, because it isn’t clear where it would be kept.',
  'aiModels.noKey': 'No key yet',
  'aiModels.noneUsed': 'No key is in use. Choose one of them, or add a key.',
  'aiModels.add': 'Add key',
  'aiModels.addFor': 'Add a key for {service}',
  'aiModels.keyName': 'Name of the key',
  'aiModels.keyNumber': 'Key {n}',
  'aiModels.firstKey': 'Default',
  'aiModels.typeKey': 'Continue',
  'aiModels.saveName': 'Save',
  'aiModels.cancel': 'Cancel',
  'aiModels.keyActions': 'Actions for {name}, {service}',
  'aiModels.use': 'Use this key',
  'aiModels.rename': 'Rename',
  'aiModels.remove': 'Remove',
  'aiModels.inUse': 'In use',
  'aiModels.key.gone':
    'It wasn’t found in the keychain. Remove it here and add it again.',
  'aiModels.key.removing':
    'It isn’t used any more, but it isn’t deleted for sure yet. Remove it once more.',
  'aiModels.key.refused':
    'macOS didn’t let Lumen use this key. Add it again, and then use the new one.',
  'aiModels.keyLeft':
    'The key isn’t used any more, but it isn’t certain yet that it is deleted.',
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
  'aiModels.unavailable': 'Chưa khả dụng',
  'aiModels.loading': 'Đang tìm các mô hình của bạn…',
  'aiModels.chat': 'Trò chuyện',
  'aiModels.first': 'Mô hình cho cuộc trò chuyện mới',
  'aiModels.firstHint':
    'Bạn có thể chọn mô hình khác trong từng cuộc trò chuyện.',
  'aiModels.oneModel':
    'Với một số dịch vụ trên internet, phiên bản này của ứng dụng chỉ có một mô hình.',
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
  'aiModels.byItself': 'Những việc Lumen tự làm',
  'aiModels.byItselfHint':
    'Các việc này có mô hình riêng. Lựa chọn của bạn cho Trò chuyện không đổi và không dừng các việc này.',
  'aiModels.pausedHint':
    'Phiên bản này của ứng dụng đã tạm dừng tất cả các việc này. Lựa chọn của bạn cho Trò chuyện không làm chúng chạy lại. Đây là các mô hình của chúng.',
  'aiModels.suggestions': 'Gợi ý',
  'aiModels.connections': 'Liên kết',
  'aiModels.background': 'Việc chạy nền',
  'aiModels.jobOff': 'Tắt',
  'aiModels.noModel': 'Chưa có mô hình',
  'aiModels.keys': 'Khóa',
  'aiModels.kept':
    'Khóa của bạn nằm trong chuỗi khóa của máy Mac này. Trang này không bao giờ thấy khóa.',
  'aiModels.keptInFile':
    'Lumen giữ khóa trong một tệp trên máy Mac này thay vì chuỗi khóa, nên không thêm được khóa ở đây.',
  'aiModels.keptNever':
    'Phiên bản này của ứng dụng chưa lưu hay thay đổi được khóa. Một phiên bản sau sẽ cho bạn lưu khóa.',
  'aiModels.keptUnclear':
    'Hiện chưa thêm được khóa, vì chưa rõ khóa sẽ được giữ ở đâu.',
  'aiModels.noKey': 'Chưa có khóa',
  'aiModels.noneUsed':
    'Chưa có khóa nào được dùng. Hãy chọn một khóa hoặc thêm khóa.',
  'aiModels.add': 'Thêm khóa',
  'aiModels.addFor': 'Thêm khóa cho {service}',
  'aiModels.keyName': 'Tên của khóa',
  'aiModels.keyNumber': 'Khóa {n}',
  'aiModels.firstKey': 'Mặc định',
  'aiModels.typeKey': 'Tiếp tục',
  'aiModels.saveName': 'Lưu',
  'aiModels.cancel': 'Hủy',
  'aiModels.keyActions': 'Thao tác cho {name}, {service}',
  'aiModels.use': 'Dùng khóa này',
  'aiModels.rename': 'Đổi tên',
  'aiModels.remove': 'Gỡ',
  'aiModels.inUse': 'Đang dùng',
  'aiModels.key.gone':
    'Không tìm thấy khóa này trong chuỗi khóa. Hãy gỡ ở đây rồi thêm lại.',
  'aiModels.key.removing':
    'Khóa không còn được dùng, nhưng chưa chắc đã bị xóa. Hãy gỡ thêm một lần nữa.',
  'aiModels.key.refused':
    'macOS chưa cho Lumen dùng khóa này. Hãy thêm lại khóa, rồi dùng khóa mới.',
  'aiModels.keyLeft': 'Khóa không còn được dùng, nhưng chưa chắc đã bị xóa.',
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
