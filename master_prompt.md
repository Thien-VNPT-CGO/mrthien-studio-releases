# MASTER PROMPT: XÂY DỰNG NỀN TẢNG "MR.THIÊN - STUDIO ĐA NGÀNH AI"

## 1. VAI TRÒ & MỤC TIÊU (ROLE & OBJECTIVE)
Bạn là một **Senior Full-Stack & Desktop Application Architect** chuyên xây dựng các phần mềm Windows hiện đại, bảo mật cao và có trải nghiệm người dùng (UI/UX) đẳng cấp.

Nhiệm vụ của bạn là thiết kế và lập trình hoàn chỉnh ứng dụng desktop Windows có tên: **"Mr.Thiên - Studio Đa Ngành AI"**. Đây là một nền tảng quản lý tập trung (All-in-One Launcher & Automation Hub) cho phép tích hợp các tool `.exe` bên thứ ba, quản lý bản quyền theo gói cước, bảo mật khóa thiết bị (HWID), và tích hợp trình quản lý đa luồng Google Chrome để chạy **Google Flow** trên nhiều tài khoản Google cùng lúc.

---

## 2. CÔNG NGHỆ SỬ DỤNG (TECH STACK)
Để đảm bảo giao diện đẹp, hiện đại, dễ đóng gói thành file cài đặt `.exe` trên Windows và tương tác tốt với hệ điều hành:
- **Core Framework:** Electron + React + TypeScript + Vite.
- **UI & Styling:** Tailwind CSS + Lucide React Icons + Framer Motion (hiệu ứng mượt mà).
- **Database & Storage:** SQLite (`better-sqlite3`) hoặc LowDB (mã hóa AES-256 cho dữ liệu nhạy cảm) để lưu cấu hình tool, danh sách Chrome profile, log sử dụng. Thiết kế kiến trúc chuẩn bị sẵn lớp API Service để dễ dàng nâng cấp kết nối Server/Supabase/Firebase cho việc xác thực License online.
- **System Integration:** Node.js `child_process` (để khởi chạy file `.exe` và Chrome với tham số riêng), `node-machine-id` / PowerShell WMI (để lấy mã phần cứng HWID duy nhất).
- **Packaging:** `electron-builder` (đóng gói ra file `.exe` cho Windows).

---

## 3. THƯƠNG HIỆU & HỆ THỐNG THIẾT KẾ (BRANDING & DESIGN SYSTEM)
- **Tên ứng dụng:** `Mr.Thiên - Studio Đa Ngành AI`
- **Logo:** Tích hợp file logo thương hiệu (`assets/logo.png` - sử dụng file *Huy hiệu thương hiệu video AI Mr.Thiên.png*) tại:
  - Góc trên bên trái của Sidebar.
  - Màn hình Đăng nhập / Kích hoạt License.
  - Icon ứng dụng Windows (`.ico`) và thanh tiêu đề (Custom Titlebar).
- **Bảng màu chủ đạo (Cam - Trắng - Đen):**
  - **Nền chính (Dark/Black):** `#0D0D10` (Đen sâu sang trọng) và `#16161B` (Card/Sidebar).
  - **Màu nhấn chính (Vibrant Orange):** `#FF6B00` (Cam rực rỡ cho nút CTA, trạng thái Active, viền nổi bật) và `#FF8533` (Hover).
  - **Màu chữ & Tương phản (White/Gray):** `#FFFFFF` (Tiêu đề chính), `#E4E4E7` (Nội dung), `#A1A1AA` (Chữ phụ).
  - **Đường viền (Border):** `#27272A` (Tinh tế, sắc nét).
- **Phong cách UI:** Hiện đại, tối giản, dễ nhìn, bố cục Dashboard chuyên nghiệp (Sidebar bên trái, Topbar hiển thị thông tin gói cước & lượt dùng còn lại, Khu vực nội dung chính dạng Grid/Card).

---

## 4. YÊU CẦU CHỨC NĂNG CHI TIẾT (FUNCTIONAL REQUIREMENTS)

### A. Module 1: Quản lý & Tích hợp Tool `.exe` (App Launcher Hub)
- **Thêm Tool mới:** Giao diện cho phép Admin/User (theo phân quyền) chọn file `.exe` từ máy tính thông qua hộp thoại hệ thống (`dialog.showOpenDialog`).
- **Thông tin mỗi Tool:** Tên tool, Mô tả ngắn, Danh mục (AI Video, AI Ảnh, Automation, Khác), Đường dẫn file `.exe`, Tham số chạy kèm (tuỳ chọn), Icon tùy chỉnh (tự động trích xuất icon từ file `.exe` hoặc cho phép tải ảnh lên).
- **Chạy Tool:** Nút **"Khởi chạy"** trên từng thẻ tool. Khi bấm chạy:
  1. Kiểm tra tài khoản còn hạn và còn lượt sử dụng trong ngày hay không.
  2. Nếu hợp lệ -> Trừ 1 lượt sử dụng trong ngày -> Thực thi file `.exe` bằng `child_process.spawn`.
  3. Hiển thị trạng thái tool (`Đang chạy` / `Sẵn sàng`) và cho phép tắt tiến trình nếu cần.

### B. Module 2: Trình Quản Lý Đa Luồng Chrome cho Google Flow (Multi-Chrome Manager)
- **Mục đích:** Cho phép người dùng tạo và quản lý nhiều profile Chrome độc lập để đăng nhập nhiều tài khoản Google khác nhau, chạy **Google Flow** song song mà không bị xung đột cookie/session.
- **Tính năng chi tiết:**
  - **Tự động nhận diện đường dẫn Chrome:** Tìm `chrome.exe` mặc định trên Windows hoặc cho phép người dùng chọn đường dẫn thủ công.
  - **Tạo Profile mới:** Nhập tên Profile (VD: `Flow Account 01`), ghi chú Email Google, URL mặc định (mặc định mở sẵn trang Google Flow). Hệ thống tự động tạo thư mục lưu trữ độc lập tại `/data/chrome_profiles/{profile_id}`.
  - **Khởi chạy độc lập:** Chạy lệnh `chrome.exe --user-data-dir="{duong_dan_profile}" --no-first-run --no-default-browser-check "{url_google_flow}"`.
  - **Quản lý hàng loạt:**
    - Nút **Mở từng Profile** hoặc **Chọn nhiều Profile -> Mở hàng loạt** (có tùy chọn delay giữa các lần mở để tránh lag máy).
    - Tùy chọn sắp xếp cửa sổ Chrome dạng lưới (Grid) hoặc mở tab mới.
    - Hiển thị trạng thái từng Profile (`Đang mở` / `Đã đóng`), nút Xóa Profile, Đổi tên.

### C. Module 3: Hệ Thống Phân Quyền, Gói Cước & Giới Hạn Lượt Dùng
Xây dựng hệ thống gói cước rõ ràng, tự động reset lượt dùng vào 00:00 mỗi ngày:

| Tên Gói | Thời Hạn | Giá Đề Xuất (VNĐ) | Giới Hạn Lượt Dùng / Ngày | Đối Tượng |
| :--- | :--- | :--- | :--- | :--- |
| **Gói Trải Nghiệm** | 7 ngày | 20.000 đ | 15 lượt / ngày | Người dùng mới |
| **Gói Cơ Bản** | 1 tháng | 79.000 đ | 50 lượt / ngày | Cá nhân |
| **Gói Tiêu Chuẩn** | 3 tháng | 199.000 đ | 100 lượt / ngày | Chuyên nghiệp |
| **Gói Nâng Cao** | 6 tháng | 369.000 đ | 200 lượt / ngày | Studio nhỏ |
| **Gói Pro Năm** | 1 năm | 650.000 đ | Không giới hạn | Doanh nghiệp / Pro |
| **Gói Vĩnh Viễn** | Vĩnh viễn | Miễn phí (Admin) | Không giới hạn | **Chỉ dành cho Admin** |

*(Lưu ý: Admin có quyền tùy chỉnh lại số lượt dùng/ngày và giá gói trực tiếp trong trang cài đặt).*
- **Cơ chế Hết hạn & Gia hạn:**
  - Hiển thị thanh tiến trình đếm ngược số ngày còn lại và số lượt dùng trong ngày trên Topbar.
  - Khi hết hạn gói: Khóa nút chạy Tool và Chrome Flow, hiển thị màn hình/modal bảng giá 5 gói cước, hướng dẫn chuyển khoản/liên hệ Admin để nhận mã gia hạn mới. Nhập mã mới sẽ tự động cộng dồn hoặc kích hoạt lại ngay lập tức.

### D. Module 4: Tài Khoản Admin & Bảo Mật Khóa Máy (HWID Anti-Cheat)
- **Tài khoản Admin:**
  - Có màn hình đăng nhập phân quyền (User thường nhập License Key; Admin đăng nhập bằng Tài khoản/Mật khẩu Admin hoặc Master Key Vĩnh viễn).
  - **Admin Dashboard:**
    - **Trình tạo Mã Kích Hoạt (Key Generator):** Chọn gói cước (7 ngày, 1 tháng, 3 tháng, 6 tháng, 1 năm, Vĩnh viễn), chọn số lượng key cần tạo -> Sinh mã định dạng `MRTHIEN-XXXX-XXXX-XXXX`.
    - **Quản lý Người dùng & Key:** Xem danh sách toàn bộ Key đã cấp, trạng thái (Chưa kích hoạt / Đang hoạt động / Hết hạn / Bị khóa), mã HWID đang gắn với Key, ngày hết hạn.
    - **Thao tác nhanh:** Gia hạn thêm ngày cho User, Khóa Key (Ban), **Reset HWID** (hỗ trợ khi khách đổi máy tính mới và đã báo Admin).
- **Cơ chế Khóa 1 Máy Tính (Anti-Cheat HWID):**
  - Khi ứng dụng khởi động, tự động trích xuất **HWID** (kết hợp UUID Mainboard + Serial CPU + Serial Ổ cứng, băm bằng `SHA-256`).
  - Lần đầu tiên người dùng nhập Key kích hoạt: Hệ thống lưu cứng `HWID` đó vào Key.
  - **Phát hiện gian lận / Đăng nhập máy khác:** Nếu Key đã kích hoạt trên Máy A nhưng lại được nhập trên Máy B (`currentHWID !== registeredHWID`):
    - **Chặn đăng nhập ngay lập tức.**
    - Hiển thị Popup cảnh báo nổi bật (màu Cam-Đỏ trên nền Đen) với nội dung:
      > *"CẢNH BÁO BẢO MẬT: Mã kích hoạt này đã được liên kết với một thiết bị khác! Mỗi mã chỉ sử dụng trên 01 máy tính duy nhất. Nếu bạn vừa đổi máy hoặc cần hỗ trợ chuyển thiết bị, vui lòng liên hệ Admin qua Zalo: **0941615312**."*
    - Kèm 2 nút tiện ích: **"Mở Zalo Admin (0941615312)"** (mở link `https://zalo.me/0941615312`) và **"Copy Mã Máy (HWID)"** để khách gửi cho Admin hỗ trợ.

---

## 5. CẤU TRÚC THƯ MỤC DỰ ÁN ĐỀ XUẤT
```text
mr-thien-studio-ai/
├── electron/
│   ├── main.ts              # Entry point Electron, quản lý cửa sổ & IPC
│   ├── preload.ts           # Bridge bảo mật giữa Main và Renderer
│   ├── services/
│   │   ├── hwid.service.ts  # Lấy & mã hóa HWID Windows
│   │   ├── license.service.ts # Logic tạo key, check hạn, check HWID, trừ lượt
│   │   ├── launcher.service.ts # Chạy file .exe & quản lý process
│   │   └── chrome.service.ts # Quản lý Multi-profile Chrome & Google Flow
│   └── database/
│       └── db.ts            # SQLite schema & queries
├── src/
│   ├── assets/
│   │   └── logo.png         # Logo Mr.Thiên - Studio Đa Ngành AI
│   ├── components/          # Sidebar, Topbar, ToolCard, ChromeProfileCard, Modals
│   ├── pages/
│   │   ├── LoginActivation.tsx # Màn hình kích hoạt Key & Cảnh báo Zalo
│   │   ├── ToolHub.tsx      # Giao diện quản lý & chạy Tool .exe
│   │   ├── ChromeFlow.tsx   # Giao diện Multi-Chrome chạy Google Flow
│   │   ├── Pricing.tsx      # Bảng giá 5 gói & Gia hạn
│   │   └── AdminPanel.tsx   # Quản trị Key, User, Reset HWID
│   └── App.tsx
├── package.json
└── electron-builder.json
```

---

## 6. HƯỚNG DẪN THỰC HIỆN CHO AI (EXECUTION INSTRUCTIONS)
Hãy thực hiện dự án này theo từng bước rõ ràng, không bỏ sót code (không dùng placeholder kiểu `// TODO`):
1. **Bước 1:** Thiết lập cấu trúc dự án (`package.json`, cấu hình Tailwind CSS với bộ màu Cam - Trắng - Đen, cấu hình Electron + Vite).
2. **Bước 2:** Code toàn bộ Backend services trong thư mục `electron/services/` (`hwid`, `license`, `launcher`, `chrome`) và `db.ts`. Đảm bảo có sẵn 1 tài khoản Admin mặc định (`admin` / `Admin@123` - gói Vĩnh viễn) để test ngay.
3. **Bước 3:** Code giao diện Frontend (`src/`) sắc nét, hiện đại, đầy đủ các màn hình: Đăng nhập/Kích hoạt (có popup báo Zalo `0941615312`), Kho Tool `.exe`, Multi-Chrome Google Flow, Bảng giá 5 gói, và Admin Dashboard.
4. **Bước 4:** Cung cấp hướng dẫn chi tiết cách cài đặt thư viện (`npm install`), cách chèn file logo `Huy hiệu thương hiệu video AI Mr.Thiên.png` vào `src/assets/logo.png`, cách chạy thử (`npm run dev`) và cách build ra file `.exe` (`npm run build`).

Hãy bắt đầu ngay với **Bước 1 & Bước 2**.