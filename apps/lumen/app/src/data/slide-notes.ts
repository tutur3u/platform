/** The beginning also identifies a notice that runs beyond the saved preview. */
export const SLIDE_NOTICE = /^\((?:Slides missing in part or in full|Trang chiếu bị thiếu một phần hoặc toàn bộ nội dung|Các trang chiếu còn thiếu một phần hoặc toàn bộ nội dung): /mu;
export const SLIDES = new RegExp(SLIDE_NOTICE.source + '([\\d, -]+)\\.\\)$', 'gmu');
