# Student Lesson Tracker

Ứng dụng web quản lý lịch dạy và theo dõi buổi học của từng học viên: lịch cố định theo tuần, tự sinh lịch theo tháng, Mark Done một chạm, học bù / vắng / hủy, thống kê, lịch sử thay đổi, export CSV, backup/restore. Giao diện tối ưu cho iPhone (có thể "Thêm vào Màn hình chính" như một app) và máy tính.

**Stack:** React 18 + TypeScript · Vite · Tailwind CSS v4 + component kiểu shadcn/ui (Radix) · TanStack Query · Supabase (Postgres + Auth + Realtime) · Vercel.

---

## 0. Cách đơn giản nhất: dùng như một app Claude (không cần Supabase)

`npm run build:demo` tạo một file `dist-demo/index.html`. Khi file này được đăng thành artifact trên Claude (có khai báo `db`, `user`, `downloads`), dữ liệu tự lưu vào tài khoản Claude của người dùng (thư mục riêng `data/users/<id>/`) và đồng bộ giữa điện thoại và máy tính. Không cần server, không cần đăng nhập thêm. Xem `src/data/artifactStore.ts`.

Thứ tự lưu trữ app tự chọn: Supabase (nếu có biến môi trường) → cloud của Claude (nếu mở trong Claude) → trình duyệt (localStorage).

### GitHub Pages

Thư mục `docs/` chứa sẵn bản build. Vào repo → **Settings → Pages → Branch: `main`, folder: `/docs`** → Save. Khi sửa code, chạy `npm run build:pages` rồi commit lại `docs/`. Trên GitHub Pages dữ liệu lưu trong trình duyệt của từng người dùng.

## 1. Chạy thử nhanh (không cần Supabase)

```bash
npm install
npm run dev          # http://localhost:5173
```

Khi chưa cấu hình Supabase, ứng dụng chạy ở **chế độ demo**: dữ liệu lưu trong trình duyệt (localStorage), không cần đăng nhập. Mọi quy tắc nghiệp vụ giống hệt bản cloud.

`npm run build:demo` tạo **một file HTML duy nhất** (`dist-demo/index.html`) mở được ở bất kỳ đâu, kể cả không có server.

## 2. Cài đặt Supabase (dữ liệu cloud + đăng nhập + đồng bộ)

1. Tạo project tại <https://supabase.com> (gói Free là đủ).
2. Mở **SQL Editor**, chạy lần lượt 2 file:
   - `supabase/migrations/20261130000000_init.sql` – bảng, ràng buộc, RLS, trigger lịch sử, hàm nghiệp vụ.
   - `supabase/migrations/20261130000001_realtime.sql` – bật đồng bộ realtime giữa các thiết bị.

   (Hoặc dùng Supabase CLI: `supabase link --project-ref <ref>` rồi `supabase db push`.)
3. **Authentication → URL Configuration**: đặt *Site URL* là địa chỉ app (vd. `https://lesson-tracker.vercel.app`) và thêm `http://localhost:5173` vào *Redirect URLs*.
4. **Authentication → Providers → Email**: bật Email. Nếu chỉ một mình bạn dùng, có thể tắt "Confirm email" cho nhanh; nếu không, xác nhận qua email sau khi đăng ký.
5. Sao chép `.env.example` thành `.env.local` và điền **Project URL** + **anon public key** (Project Settings → API):

   ```bash
   VITE_SUPABASE_URL=https://xxxx.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJ...
   ```
6. `npm run dev` → màn hình đăng nhập xuất hiện → Đăng ký → dùng.

> Anon key là khóa công khai, an toàn để đặt ở frontend: mọi bảng đều bật Row Level Security, mỗi giáo viên chỉ đọc/ghi được dữ liệu của chính mình.

## 3. Triển khai lên Vercel

1. Đẩy mã nguồn lên GitHub.
2. Vercel → **Add New Project** → chọn repo. Framework: *Vite* (tự nhận). Build command `npm run build`, output `dist`.
3. **Environment Variables**: thêm `VITE_SUPABASE_URL` và `VITE_SUPABASE_ANON_KEY`.
4. Deploy. Cập nhật *Site URL* trong Supabase thành domain Vercel.

`vercel.json` đã cấu hình để mọi đường dẫn (vd. `/students/abc`) đều trả về app khi refresh.

**Cài lên iPhone:** mở app bằng Safari → nút Chia sẻ → *Thêm vào Màn hình chính*. App chạy toàn màn hình với icon riêng.

## 4. Kiểm thử

```bash
npm test            # 57 test: logic lịch + chạy migration SQL thật trên PostgreSQL (PGlite)
npm run typecheck
```

- `tests/logic.test.ts` – sinh lịch (ví dụ 12/2026 trong đề bài), năm nhuận, đổi lịch theo phiên bản, học bù, hoàn tác, cảnh báo trùng lịch, cách đếm buổi.
- `tests/db.test.ts` – chạy **đúng file migration** trên Postgres trong bộ nhớ: RLS cô lập giữa giáo viên, ràng buộc chống trùng, trigger lịch sử, đổi lịch chỉ ảnh hưởng tương lai, tạm dừng học viên, backup → restore. Có test đối chiếu kết quả SQL với bản TypeScript.
- `tests/repo.test.ts` – luồng đầy đủ qua tầng dữ liệu, xung đột khi 2 thiết bị sửa cùng lúc.
- `e2e/flow.py` – kịch bản trình duyệt trên màn hình iPhone: tạo học viên → sinh lịch 12/2026 → học bù 07/12 → 10/12 (cảnh báo khi chọn 09/12) → reload → Mark Done → hoàn tác → dashboard → backup/restore → đổi lịch → học viên thứ hai.

## 5. Quy tắc nghiệp vụ

| Yêu cầu | Cách thực hiện |
|---|---|
| Lịch tự sinh theo thứ cố định | `regularDates()` duyệt từng ngày trong tháng bằng phép tính UTC (đúng số ngày/tháng, năm nhuận, thứ). Các tháng đang xem + 6 tháng gần nhất được sinh tự động. |
| Không tạo trùng khi refresh / mở lại / nhiều thiết bị | Ràng buộc `unique (student_id, original_date)` + `upsert … ignoreDuplicates`. Sinh lại bao nhiêu lần cũng cho cùng kết quả. |
| Học bù không phải buổi mới, không đếm trùng | Học bù là **cùng một dòng** buổi học, chỉ đổi `actual_date`. Ngày gốc (`original_date`) không bao giờ đổi (trigger chặn). |
| Hoàn thành chỉ một lần | Mỗi buổi là một dòng với một trạng thái; Done → Done bị từ chối. `completed_at` do trigger quản lý. |
| Đổi lịch cố định chỉ áp dụng tương lai | Lịch cố định có **phiên bản** (`schedule_versions`) hiệu lực từ ngày mai. Ngày quá khứ vẫn dùng phiên bản cũ. Chỉ xóa các buổi tương lai *chưa từng chỉnh sửa*; buổi đã Done/học bù/có ghi chú luôn được giữ. |
| Phân biệt định kỳ và học bù | `actual_date ≠ original_date` ⇒ buổi học bù. Lịch hiển thị "bù 07/12" ở ngày bù và "→ 10/12" ở ngày gốc. |
| Cảnh báo trùng lịch | Khi chọn ngày bù: cảnh báo nếu trùng ngày học định kỳ (kể cả tháng chưa sinh) hoặc trùng buổi bù khác của học viên; thông báo nếu ngày đó đã có học viên khác; cảnh báo nếu ngoài thời gian học. |
| Lịch sử đầy đủ | Trigger ghi mọi thay đổi trạng thái / ngày / ghi chú vào `lesson_events`. Client chỉ đọc được, không sửa/xóa. |
| Không ghi đè dữ liệu giữa thiết bị | Cập nhật kèm `updated_at` cũ (optimistic concurrency); nếu thiết bị khác vừa sửa, app báo và tải lại. Realtime tự làm mới các thiết bị đang mở. |
| Vắng mặt có trừ buổi không? | Có: Absent tính là đã học (trừ buổi, tính vào tháng học). Cancelled không bao giờ trừ. |
| Tháng học | Tính theo gói buổi của từng học viên (mặc định 8 buổi = 1 tháng), không theo tháng lịch. |

Trạng thái: **Pending** (xám) · **Done** (xanh lá) · **Make-up** đã hẹn (cam) · **Cancelled** (đỏ nhạt) · **Absent** (đỏ).
Hoàn tác: Done/Absent/Cancelled → về Pending (hoặc về Make-up nếu buổi đã được dời).

## 6. Cấu trúc thư mục

```
supabase/migrations/   SQL schema, RLS, trigger, hàm save_student / sync_student_lessons / restore_backup
src/lib/               logic thuần (dates, schedule, lessons, csv) – không phụ thuộc UI, có test
src/data/              Repository: SupabaseRepository (cloud) & LocalRepository (demo), service, hooks React Query
src/components/        UI: lịch tháng, popup buổi học, form học viên, layout, ui/ (kiểu shadcn)
src/pages/             Dashboard, Students, Student Detail, Monthly Calendar, Lesson History, Settings
tests/                 Vitest (logic, database, repository)
e2e/                   Kịch bản Playwright
```

Muốn thêm nguồn dữ liệu khác (vd. API riêng), chỉ cần viết một lớp mới theo interface `Repository` trong `src/data/repository.ts`.

## 7. Sao lưu

Settings → **Tải bản sao lưu** (JSON: học viên, lịch cố định, buổi học, lịch sử, cài đặt). **Khôi phục từ file** thay thế toàn bộ dữ liệu hiện tại trong một giao dịch (hàm `restore_backup`). Nên tải sao lưu định kỳ, kể cả khi dùng Supabase.
