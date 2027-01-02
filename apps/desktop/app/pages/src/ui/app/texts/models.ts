/** Settings, AI models and keys. */
export const en = {
  'aiModels.loading': 'Looking for your models…',
  'aiModels.defaults': 'Which model does what',
  'aiModels.first': 'New chats',
  'aiModels.notReady':
    'This model isn’t ready now. Until it is, Chat takes one on this Mac, or none.',
  'aiModels.automatic': 'Automatic, on this Mac',
  'aiModels.isOff': 'AI is turned off',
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
    'The AI engine stores keys in an unencrypted file on this Mac. Anyone who can read that file can see the keys. You can’t add keys here.',
  'aiModels.keptNever':
    'Saving, changing and removing keys isn’t available in this version. Keys you saved earlier still work. To stop using an old key, cancel it at the service.',
  'aiModels.keptUnclear':
    'No key can be added right now, because it isn’t clear where it would be kept.',
  'aiModels.noKey': 'No key yet',
  'aiModels.noneUsed': 'No key is in use. Choose one of them, or add a key.',
  'aiModels.keySaved': 'Key saved',
  'aiModels.keysSaved': '{n} keys saved',
  'aiModels.keysOf': 'Keys for {service}',
  'aiModels.inUse': 'In use',
  'aiModels.useShort': 'Use',
  'aiModels.useNamed': 'Use the key {name}',
  'aiModels.moreFor': 'More for the key {name}, {service}',
  'aiModels.keyShort.gone': 'Not found',
  'aiModels.keyShort.removing': 'Not deleted yet',
  'aiModels.keyShort.refused': 'Not allowed',
  'aiModels.keyShort.damaged': 'Can’t be read',
  'aiModels.isSaved': '{name} is saved.',
  'aiModels.asking': 'Asking {service}…',
  'aiModels.answer.accepted':
    '{service} accepted {name}. Whether credit is left shows only when you use it.',
  'aiModels.answer.refused':
    '{service} didn’t accept {name}. Copy the key again there, or create a new one, and replace this one.',
  'aiModels.answer.not_allowed':
    '{service} knows {name}, but doesn’t let it be checked. Look at its permissions there. Chat may still work.',
  'aiModels.answer.no_credit':
    '{service} says there is no credit for {name}. Add credit there.',
  'aiModels.answer.limited':
    '{service} gets too many requests with {name} now, or its limit is used up. Wait a while, then try again.',
  'aiModels.answer.no_connection':
    'There is no connection to {service}, so {name} wasn’t checked. Check your internet and try again.',
  'aiModels.answer.no_answer':
    '{service} didn’t answer, so nothing is known about {name}. Try again.',
  'aiModels.answer.service_down':
    '{service} has a problem of its own now, so nothing is known about {name}. Try again later.',
  'aiModels.answer.unclear':
    '{service} gave an answer that Tuturuuu doesn’t know, so nothing is known about {name}.',
  'aiModels.savedNotUsed':
    'The new key is saved, but it isn’t certain that it is in use. The old one is still there. Choose the one you want in the list.',
  'aiModels.loadingKeys': 'Loading your keys…',
  'aiModels.check': 'Check key',
  'aiModels.replace': 'Replace key',
  'aiModels.add': 'Add key',
  'aiModels.addFor': 'Add a key for {service}',
  'aiModels.keyName': 'Name of the key',
  'aiModels.keyNumber': 'Key {n}',
  'aiModels.saveName': 'Save',
  'aiModels.cancel': 'Cancel',
  'aiModels.rename': 'Rename',
  'aiModels.remove': 'Delete key',
  'aiModels.key.gone':
    'It wasn’t found in the keychain. Remove it here and add it again.',
  'aiModels.key.removing':
    'It isn’t used any more, but it isn’t deleted for sure yet. Remove it once more.',
  'aiModels.key.refused':
    'macOS didn’t let the AI engine use this key. Add it again, and then use the new one.',
  'aiModels.keyLeft':
    'The old key isn’t used any more, but it isn’t certain that it is deleted. To be safe, cancel it at the service.',
  'aiModels.invalid_key':
    'That doesn’t look like a key. Nothing was saved. Please copy it again.',
  'aiModels.invalid_key_label':
    'Another key of this service has this name, or the name can’t be used. Nothing was changed.',
  'aiModels.key.damaged':
    'This key can’t be read. Delete it here and add it again.',
  'aiModels.key_already_saved':
    'This key is already saved for this service, so it wasn’t added again.',
  'aiModels.key_file_busy':
    'Another change to your keys is still going on. Wait a moment, look at the list, and then try again.',
  'aiModels.key_change_running':
    'The keychain hasn’t finished an earlier change yet. Wait a moment, look at the list, and then try again.',
  'aiModels.data_folder_changed':
    'The folder of the AI engine was moved or replaced, so no key was read or changed. Restart Tuturuuu.',
  'aiModels.key_denied':
    'macOS didn’t give out the key, so nothing was sent. Try again and allow it when macOS asks.',
  'aiModels.key_unavailable':
    'The key couldn’t be read in time, so nothing was sent. Unlock your Mac’s keychain and try again.',
  'aiModels.offline_on':
    'Tuturuuu is offline, so nothing was sent. Go online and try again.',
  'aiModels.offline_stopped':
    'Tuturuuu went offline before an answer came. Go online and try again.',
  'aiModels.project_stays_here':
    'This project stays on this Mac, so nothing was sent to the service.',
  'aiModels.stays_here_stopped':
    'This project now stays on this Mac, so the request was stopped.',
  'aiModels.web_ours':
    'This project has used the web, so nothing from it goes to Tuturuuu AI Studio. The key wasn’t checked and stays saved.',
  'aiModels.cannot_check':
    'This version of the AI engine can’t check keys. The key stays saved. Update Tuturuuu to check it.',
  'aiModels.app_unconfirmed':
    'Tuturuuu couldn’t confirm that its own files are unchanged, so no key was sent. Restart Tuturuuu and try again.',
  'aiModels.key_not_saved':
    'The keychain didn’t take the key, so it wasn’t saved. Unlock your Mac’s keychain and try again.',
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
    'The AI engine doesn’t use the keychain now, so nothing was changed.',
  'aiModels.key_removal_pending':
    'An older key isn’t deleted yet, so nothing was saved. Remove that one first.',
  'aiModels.own_key_unreadable':
    'A key of this library can’t be read. Nothing was changed.',
  'aiModels.keys_refused':
    'No key was asked for, because it wouldn’t go into the keychain for sure.',
  'aiModels.keys_never':
    'This version of the app can’t save or change keys. Nothing was changed.',
  'aiModels.key_place_changed':
    'Nothing was saved: the AI engine doesn’t keep keys in the keychain any more.',
  'aiModels.key_maybe_in_file':
    'While the key was being saved, the AI engine began to keep keys in a file. The key may be in that file. Remove it here, and cancel it at the service.',
  'aiModels.model_gone':
    'This model isn’t there any more. Nothing was changed.',
  'aiModels.turned_off': 'AI is turned off. Turn it on first.',
  'aiModels.not_kept':
    'This Mac couldn’t save your choice. The last one still counts.',
  'aiModels.workspace_deleted':
    'The library that was open isn’t there any more.',
  'aiModels.invalid_request': 'This can’t be done here. Nothing was changed.',
  'aiModels.offline':
    'The AI engine isn’t running. Wait a moment and try again. If that doesn’t help, restart Tuturuuu.',
  'aiModels.other_version':
    'This page doesn’t work with this version of the AI engine yet.',
  'aiModels.unknown':
    'It isn’t certain whether that was done. The list shows what is so now.',
  'aiModels.failed':
    'Something went wrong in Tuturuuu. Try again. If it happens again, restart the app.',
} as const;

export const vi: Record<keyof typeof en, string> = {
  'aiModels.loading': 'Đang tìm các mô hình của bạn…',
  'aiModels.defaults': 'Mô hình cho từng việc',
  'aiModels.first': 'Cuộc trò chuyện mới',
  'aiModels.notReady':
    'Mô hình này hiện chưa sẵn sàng. Trong lúc đó, Trò chuyện dùng một mô hình trên máy Mac này, hoặc không dùng mô hình nào.',
  'aiModels.automatic': 'Tự động, trên máy Mac này',
  'aiModels.isOff': 'AI đang tắt',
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
    'Bộ máy AI lưu khóa trong một tệp không mã hóa trên máy Mac này. Ai đọc được tệp cũng xem được khóa. Bạn không thể thêm khóa ở đây.',
  'aiModels.keptNever':
    'Phiên bản này chưa có tính năng lưu, thay đổi hoặc gỡ khóa. Các khóa bạn đã lưu trước đây vẫn dùng được. Để ngừng dùng một khóa cũ, hãy hủy khóa đó tại dịch vụ đã cấp.',
  'aiModels.keptUnclear':
    'Hiện chưa thêm được khóa, vì chưa rõ khóa sẽ được giữ ở đâu.',
  'aiModels.noKey': 'Chưa có khóa',
  'aiModels.noneUsed':
    'Chưa có khóa nào được dùng. Hãy chọn một khóa hoặc thêm khóa.',
  'aiModels.keySaved': 'Đã lưu khóa',
  'aiModels.keysSaved': 'Đã lưu {n} khóa',
  'aiModels.keysOf': 'Khóa cho {service}',
  'aiModels.inUse': 'Đang dùng',
  'aiModels.useShort': 'Dùng',
  'aiModels.useNamed': 'Dùng khóa {name}',
  'aiModels.moreFor': 'Thao tác khác với khóa {name}, {service}',
  'aiModels.keyShort.gone': 'Không tìm thấy',
  'aiModels.keyShort.removing': 'Chưa xóa xong',
  'aiModels.keyShort.refused': 'Không được phép',
  'aiModels.keyShort.damaged': 'Không đọc được',
  'aiModels.isSaved': 'Đã lưu {name}.',
  'aiModels.asking': 'Đang hỏi {service}…',
  'aiModels.answer.accepted':
    '{service} chấp nhận {name}. Chỉ khi dùng mới biết còn tín dụng hay không.',
  'aiModels.answer.refused':
    '{service} không chấp nhận {name}. Hãy sao chép lại khóa hoặc tạo khóa mới tại đó, rồi thay khóa này.',
  'aiModels.answer.not_allowed':
    '{service} nhận ra {name} nhưng không cho kiểm tra khóa này. Hãy xem quyền của khóa tại đó. Trò chuyện có thể vẫn dùng được.',
  'aiModels.answer.no_credit':
    '{service} báo {name} không còn tín dụng. Hãy nạp thêm tín dụng tại đó.',
  'aiModels.answer.limited':
    '{service} đang nhận quá nhiều yêu cầu với {name}, hoặc đã hết hạn mức. Hãy chờ một lúc rồi thử lại.',
  'aiModels.answer.no_connection':
    'Không kết nối được tới {service}, nên chưa kiểm tra {name}. Hãy kiểm tra mạng rồi thử lại.',
  'aiModels.answer.no_answer':
    '{service} không trả lời, nên chưa biết {name} có dùng được không. Hãy thử lại.',
  'aiModels.answer.service_down':
    '{service} đang gặp sự cố, nên chưa biết {name} có dùng được không. Hãy thử lại sau.',
  'aiModels.answer.unclear':
    '{service} trả lời theo cách Tuturuuu không hiểu, nên chưa biết {name} có dùng được không.',
  'aiModels.savedNotUsed':
    'Đã lưu khóa mới, nhưng chưa chắc khóa này đang được dùng. Khóa cũ vẫn còn. Hãy chọn khóa bạn muốn trong danh sách.',
  'aiModels.loadingKeys': 'Đang tải danh sách khóa…',
  'aiModels.check': 'Kiểm tra khóa',
  'aiModels.replace': 'Thay khóa',
  'aiModels.add': 'Thêm khóa',
  'aiModels.addFor': 'Thêm khóa cho {service}',
  'aiModels.keyName': 'Tên của khóa',
  'aiModels.keyNumber': 'Khóa {n}',
  'aiModels.saveName': 'Lưu',
  'aiModels.cancel': 'Hủy',
  'aiModels.rename': 'Đổi tên',
  'aiModels.remove': 'Xóa khóa',
  'aiModels.key.gone':
    'Không tìm thấy khóa này trong chuỗi khóa. Hãy gỡ ở đây rồi thêm lại.',
  'aiModels.key.removing':
    'Khóa không còn được dùng, nhưng chưa chắc đã bị xóa. Hãy gỡ thêm một lần nữa.',
  'aiModels.key.refused':
    'macOS chưa cho bộ máy AI dùng khóa này. Hãy thêm lại khóa, rồi dùng khóa mới.',
  'aiModels.keyLeft':
    'Khóa cũ không còn được dùng, nhưng chưa chắc đã bị xóa. Để an toàn, hãy hủy khóa tại dịch vụ.',
  'aiModels.invalid_key':
    'Nội dung này không giống một khóa. Chưa có gì được lưu. Hãy sao chép lại.',
  'aiModels.invalid_key_label':
    'Một khóa khác của dịch vụ này đã có tên đó, hoặc tên này không dùng được. Chưa có gì thay đổi.',
  'aiModels.key.damaged':
    'Không đọc được khóa này. Hãy xóa khóa ở đây rồi thêm lại.',
  'aiModels.key_already_saved':
    'Khóa này đã được lưu cho dịch vụ này, nên không được thêm lần nữa.',
  'aiModels.key_file_busy':
    'Một thay đổi khác với các khóa vẫn đang diễn ra. Hãy chờ một chút, xem lại danh sách rồi thử lại.',
  'aiModels.key_change_running':
    'Chuỗi khóa chưa xử lý xong thay đổi trước đó. Hãy chờ một chút, xem lại danh sách rồi thử lại.',
  'aiModels.data_folder_changed':
    'Thư mục của bộ máy AI đã bị di chuyển hoặc thay thế, nên không khóa nào được đọc hay thay đổi. Hãy khởi động lại Tuturuuu.',
  'aiModels.key_denied':
    'macOS chưa cho dùng khóa, nên chưa gửi gì đi. Hãy thử lại và cho phép khi macOS hỏi.',
  'aiModels.key_unavailable':
    'Chưa đọc được khóa kịp lúc, nên chưa gửi gì đi. Hãy mở khóa chuỗi khóa của máy Mac rồi thử lại.',
  'aiModels.offline_on':
    'Tuturuuu đang ngoại tuyến, nên chưa gửi gì đi. Hãy kết nối mạng rồi thử lại.',
  'aiModels.offline_stopped':
    'Tuturuuu đã chuyển sang ngoại tuyến trước khi có câu trả lời. Hãy kết nối mạng rồi thử lại.',
  'aiModels.project_stays_here':
    'Dự án này chỉ ở trên máy Mac này, nên chưa gửi gì tới dịch vụ.',
  'aiModels.stays_here_stopped':
    'Dự án này giờ chỉ ở trên máy Mac này, nên yêu cầu đã bị dừng.',
  'aiModels.web_ours':
    'Dự án này đã dùng web, nên không gửi gì từ dự án tới Tuturuuu AI Studio. Khóa chưa được kiểm tra và vẫn được lưu.',
  'aiModels.cannot_check':
    'Phiên bản này của bộ máy AI chưa kiểm tra được khóa. Khóa vẫn được lưu. Hãy cập nhật Tuturuuu để kiểm tra.',
  'aiModels.app_unconfirmed':
    'Tuturuuu chưa xác nhận được rằng các tệp của ứng dụng còn nguyên vẹn, nên không gửi khóa nào. Hãy khởi động lại Tuturuuu rồi thử lại.',
  'aiModels.key_not_saved':
    'Chuỗi khóa không nhận khóa, nên khóa chưa được lưu. Hãy mở khóa chuỗi khóa của máy Mac rồi thử lại.',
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
    'Bộ máy AI hiện không dùng chuỗi khóa, nên chưa có gì thay đổi.',
  'aiModels.key_removal_pending':
    'Một khóa cũ chưa được xóa, nên chưa có gì được lưu. Hãy gỡ khóa đó trước.',
  'aiModels.own_key_unreadable':
    'Không đọc được một khóa của thư viện này. Chưa có gì thay đổi.',
  'aiModels.keys_refused':
    'Ứng dụng chưa hỏi khóa, vì chưa chắc khóa sẽ được lưu vào chuỗi khóa.',
  'aiModels.keys_never':
    'Phiên bản này của ứng dụng chưa lưu hay thay đổi được khóa. Chưa có gì thay đổi.',
  'aiModels.key_place_changed':
    'Chưa có gì được lưu: bộ máy AI không còn giữ khóa trong chuỗi khóa.',
  'aiModels.key_maybe_in_file':
    'Trong lúc lưu khóa, bộ máy AI bắt đầu giữ khóa trong một tệp. Khóa có thể nằm trong tệp đó. Hãy gỡ khóa ở đây và hủy khóa tại dịch vụ.',
  'aiModels.model_gone': 'Mô hình này không còn nữa. Chưa có gì thay đổi.',
  'aiModels.turned_off': 'AI đang tắt. Hãy bật lại trước.',
  'aiModels.not_kept':
    'Máy Mac này chưa lưu được lựa chọn của bạn. Lựa chọn trước vẫn được dùng.',
  'aiModels.workspace_deleted': 'Thư viện đang mở không còn nữa.',
  'aiModels.invalid_request':
    'Không làm được việc này ở đây. Chưa có gì thay đổi.',
  'aiModels.offline':
    'Bộ máy AI chưa chạy. Hãy chờ một chút rồi thử lại. Nếu vẫn chưa được, hãy khởi động lại Tuturuuu.',
  'aiModels.other_version': 'Trang này chưa dùng được với phiên bản này của bộ máy AI.',
  'aiModels.unknown':
    'Chưa chắc việc đó đã xong. Danh sách cho thấy tình trạng hiện tại.',
  'aiModels.failed':
    'Tuturuuu gặp lỗi. Hãy thử lại. Nếu lỗi lặp lại, hãy khởi động lại ứng dụng.',
};
