import type { enStorefront } from '../en/storefront';

export const viStorefront = {
  storefrontAnalytics: 'Bật phân tích cửa hàng',
  storefrontCheckoutMode: 'Thanh toán',
  storefrontCompareAtPrice: 'Giá so sánh',
  storefrontCorners: 'Kiểu bo góc',
  storefrontCreate: 'Cửa hàng mới',
  storefrontCurrency: 'Tiền tệ',
  storefrontDelete: 'Xóa cửa hàng',
  storefrontDeleteConfirm:
    'Xóa cửa hàng này cùng toàn bộ sản phẩm đăng bán? Thao tác này không thể hoàn tác.',
  storefrontDeleted: 'Đã xóa cửa hàng.',
  storefrontDescription: 'Mô tả',
  storefrontEdit: 'Sửa cửa hàng',
  storefrontEditorSubtitle:
    'Thiết lập nhận diện, thanh toán, quyền xem và giao diện của cửa hàng.',
  storefrontEmptyBody:
    'Biến tồn kho thành danh mục thân thiện với di động và đăng khi bạn sẵn sàng.',
  storefrontEmptyTitle: 'Tạo cửa hàng đầu tiên',
  storefrontInventoryBadges: 'Hiện tình trạng tồn kho',
  storefrontLayout: 'Bố cục sản phẩm',
  storefrontBundlesEditedOnWebsite: 'Combo được chỉnh sửa trên trang web.',
  storefrontListingCount:
    '{count, plural, =1{1 sản phẩm} other{{count} sản phẩm}}',
  storefrontListingCreate: 'Thêm sản phẩm',
  storefrontListingDelete: 'Xóa sản phẩm',
  storefrontListingDeleteConfirm:
    'Gỡ sản phẩm này khỏi cửa hàng? Sản phẩm trong Tồn kho sẽ không bị xóa.',
  storefrontListingDeleted: 'Đã xóa sản phẩm đăng bán.',
  storefrontListingEdit: 'Sửa sản phẩm',
  storefrontListingEditorSubtitle:
    'Chọn sản phẩm còn hàng và thiết lập cách hiển thị trong cửa hàng.',
  storefrontListingSaved: 'Đã lưu sản phẩm đăng bán.',
  storefrontListingTitle: 'Tên sản phẩm đăng bán',
  storefrontListingValidationError:
    'Hãy chọn sản phẩm còn hàng và nhập tên, giá cùng giới hạn đơn hàng hợp lệ.',
  storefrontListings: 'Sản phẩm đăng bán',
  storefrontListingsEmptyBody:
    'Thêm sản phẩm từ Tồn kho để cửa hàng sẵn sàng phục vụ khách hàng.',
  storefrontListingsEmptyTitle: 'Chưa có sản phẩm đăng bán',
  storefrontMaxPerOrder: 'Tối đa mỗi đơn',
  storefrontName: 'Tên cửa hàng',
  storefrontPreview: 'Xem trước',
  storefrontPrice: 'Giá',
  storefrontProduct: 'Sản phẩm',
  storefrontProductsRequired:
    'Hãy tạo sản phẩm có tồn kho trước khi thêm sản phẩm vào cửa hàng.',
  storefrontPublished: 'Đã đăng',
  storefrontSaved: 'Đã lưu cửa hàng.',
  storefrontSearch: 'Tìm cửa hàng',
  storefrontSlug: 'Địa chỉ công khai',
  storefrontStatus: 'Trạng thái',
  storefrontStatusAll: 'Tất cả',
  storefrontStatusArchived: 'Đã lưu trữ',
  storefrontStatusDraft: 'Bản nháp',
  storefrontStatusPaused: 'Tạm dừng',
  storefrontStatusPublished: 'Đã đăng',
  storefrontStockRow: 'Kho và đơn vị',
  storefrontStores: 'Cửa hàng',
  storefrontSubtitle:
    'Đăng sản phẩm, kiểm soát tồn kho và quản lý mọi cửa hàng dành cho khách hàng.',
  storefrontSurface: 'Kiểu bề mặt',
  storefrontTheme: 'Chủ đề',
  storefrontValidationError:
    'Hãy nhập tên cửa hàng, địa chỉ công khai hợp lệ và mã tiền tệ ba chữ cái.',
  storefrontVisibility: 'Quyền xem',
  storefrontVisibilityPrivate: 'Riêng tư',
  storefrontVisibilityPublic: 'Công khai',
  inputPlaceholderListingTitle: 'VD: Sổ tay thủ công',
  inputPlaceholderPrice: 'VD: 150000',
  inputPlaceholderQuantity: 'VD: 10',
  inputPlaceholderStorefrontCurrency: 'VD: VND',
  inputPlaceholderStorefrontDescription:
    'Mô tả những gì khách hàng có thể tìm thấy tại đây',
  inputPlaceholderStorefrontName: 'VD: Văn phòng phẩm Linh',
  inputPlaceholderStorefrontSearch: 'Tìm theo tên cửa hàng',
  inputPlaceholderStorefrontSlug: 'VD: van-phong-pham-linh',
} as const satisfies Record<keyof typeof enStorefront, string>;
