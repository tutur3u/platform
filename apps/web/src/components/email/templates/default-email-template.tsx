import { Head, Html, Img, Tailwind } from '@tuturuuu/transactional/react/email';
import type { UserGroupPost } from '@tuturuuu/types/db';
import type { MessageContent } from '@tuturuuu/users-core/lib/message-content';
import { cn } from '@tuturuuu/utils/format';
import { formatPostEmailBodyDate } from '@/lib/post-email-queue/date-formatting';
import { PostEmailContent } from './post-email-content';

interface Props {
  post: Pick<UserGroupPost, 'title' | 'content' | 'created_at'> & {
    /** Shown instead of the plain `content`. */
    formatted?: MessageContent | null;
    /** Families hand the homework in after this email. */
    handIn?: boolean;
  };
  /** Where a mailbox finds a file of the post. */
  mediaUrl: (mediaId: string) => string;
  groupName: string | undefined;
  isHomeworkDone?: boolean;
  username: string | undefined;
  notes: string | undefined;
  timezone?: string | null;
  unsubscribeUrl?: string;
}

const PostEmailTemplate = ({
  post,
  mediaUrl,
  groupName,
  isHomeworkDone: homeworkDone,
  username,
  notes,
  timezone,
  unsubscribeUrl,
}: Props) => {
  // Homework still to be handed in is not reported as undone.
  const isHomeworkDone =
    post.handIn && !homeworkDone ? undefined : homeworkDone;
  const vietnameseReportDate = formatPostEmailBodyDate(
    post.created_at,
    'vi',
    timezone
  );
  const englishReportDate = formatPostEmailBodyDate(
    post.created_at,
    'en-US',
    timezone
  );

  return (
    <Html>
      <Head />
      <Tailwind>
        <div className="m-4 rounded-lg border bg-gray-100 p-6 font-sans">
          <div className="mx-auto max-w-md overflow-hidden rounded-lg bg-white shadow-lg">
            <div className="px-6 py-4">
              <div className="text-center">
                <div className="w-full text-center">
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'center',
                      alignItems: 'center',
                      width: '100%',
                    }}
                  >
                    <Img
                      src="https://tuturuuu.com/media/logos/easy-email.png"
                      width="100"
                      height="38"
                    />
                  </div>
                  <div className="font-bold text-gray-800 text-lg">
                    Easy Center
                  </div>
                  <div className="font-semibold text-gray-500">
                    24 Trường Sa - Phước Long - Nha Trang
                  </div>
                  <div className="text-gray-500 text-sm">
                    (0258) 6557 457 - 0977 183 161
                  </div>
                </div>
              </div>
            </div>
            <hr />
            <div className="px-6 py-4">
              {/* <div className="flex w-full items-center justify-center text-center">
                <div className="w-fit rounded-full bg-black px-4 py-1 text-xs font-semibold text-white">
                  Tiếng Việt
                </div>
              </div> */}
              <div className="w-full pt-4 text-center">
                <div className="text-center font-semibold uppercase">
                  Báo cáo tiến độ học tập theo ngày
                </div>
                {isHomeworkDone !== undefined && (
                  <div
                    className={cn(
                      'font-semibold text-lg uppercase',
                      isHomeworkDone ? 'text-green-600' : 'text-red-600'
                    )}
                  >
                    {(isHomeworkDone
                      ? 'Đã làm bài tập'
                      : 'Chưa làm bài tập'
                    ).toUpperCase()}
                  </div>
                )}
              </div>
              <p className="text-muted-foreground text-sm">
                Trung tâm Easy thân gửi phụ huynh báo cáo tiến độ học tập của em{' '}
                <span className="font-semibold text-purple-600">
                  {username || '<Chưa có tên>'}
                </span>{' '}
                trong ngày {vietnameseReportDate}, lớp{' '}
                <span className="font-semibold underline">{groupName}</span>,
                với nội dung như sau:
              </p>
              <p className="text-muted-foreground text-sm">
                <span className="font-semibold">Bài học:</span>{' '}
                <span className="">{post.title || 'Không rõ'}</span>
              </p>
              {post.formatted ? (
                <div className="text-muted-foreground text-sm">
                  <span className="font-semibold">Nội dung:</span>
                  <PostEmailContent
                    content={post.formatted}
                    mediaUrl={mediaUrl}
                    words={{ image: 'Hình ảnh', video: 'Xem video' }}
                  />
                </div>
              ) : (
                post.content && (
                  <p className="text-muted-foreground text-sm">
                    <span className="font-semibold">Nội dung:</span>{' '}
                    <span className="whitespace-pre-line">{post.content}</span>
                  </p>
                )
              )}
              {notes && (
                <p className="text-muted-foreground text-sm">
                  <span className="font-semibold">Ghi chú:</span>{' '}
                  <span className="whitespace-pre-line">{notes}</span>
                </p>
              )}
            </div>
            <hr />
            <div className="px-6 py-4">
              {/* <div className="flex w-full items-center justify-center text-center">
                <div className="w-fit rounded-full bg-black px-4 py-1 text-xs font-semibold text-white">
                  English
                </div>
              </div> */}
              <div className="w-full pt-4 text-center">
                <div className="text-center font-semibold uppercase">
                  Daily learning progress report
                </div>
                {!(post.handIn && isHomeworkDone === undefined) && (
                  <div
                    className={cn(
                      'font-semibold text-lg uppercase',
                      isHomeworkDone ? 'text-green-600' : 'text-red-600'
                    )}
                  >
                    {(isHomeworkDone
                      ? 'Homework completed'
                      : 'Homework incompleted'
                    ).toUpperCase()}
                  </div>
                )}
              </div>
              <p className="text-muted-foreground text-sm">
                Easy Center kindly sends parents a report on the learning
                progress of{' '}
                <span className="font-semibold text-purple-600">
                  {username || '<No name>'}
                </span>{' '}
                on {englishReportDate}, class{' '}
                <span className="font-semibold underline">{groupName}</span>,
                with the following content:
              </p>
              <p className="text-muted-foreground text-sm">
                <span className="font-semibold">Lesson:</span>{' '}
                <span className="">{post.title || 'Unknown'}</span>
              </p>
              {post.formatted ? (
                <div className="text-muted-foreground text-sm">
                  <span className="font-semibold">Content:</span>
                  <PostEmailContent
                    content={post.formatted}
                    mediaUrl={mediaUrl}
                    words={{ image: 'Image', video: 'Watch the video' }}
                  />
                </div>
              ) : (
                post.content && (
                  <p className="text-muted-foreground text-sm">
                    <span className="font-semibold">Content:</span>{' '}
                    <span className="whitespace-pre-line">{post.content}</span>
                  </p>
                )
              )}
              {notes && (
                <p className="text-muted-foreground text-sm">
                  <span className="font-semibold">Note:</span>{' '}
                  <span className="whitespace-pre-line">{notes}</span>
                </p>
              )}
            </div>
            {unsubscribeUrl && (
              <>
                <hr />
                <div className="px-6 py-4 text-center">
                  <p className="text-gray-500 text-xs">
                    Nếu bạn không muốn nhận email hệ thống từ Tuturuuu, bạn có
                    thể{' '}
                    <a
                      className="text-gray-700 underline"
                      href={unsubscribeUrl}
                    >
                      hủy đăng ký
                    </a>
                    .
                  </p>
                  <p className="text-gray-500 text-xs">
                    If you do not want to receive Tuturuuu system emails, you
                    can{' '}
                    <a
                      className="text-gray-700 underline"
                      href={unsubscribeUrl}
                    >
                      unsubscribe
                    </a>
                    .
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      </Tailwind>
    </Html>
  );
};

export default PostEmailTemplate;
