# Mr.Thiên - Studio Đa Ngành AI (v1.0)

Ứng dụng desktop Windows (Electron + React + TypeScript + Vite + Tailwind) gồm:

- **Kho Tool AI**: tích hợp & khởi chạy file `.exe/.bat/.cmd`, tự trích icon, trạng thái Đang chạy / Sẵn sàng, tắt tiến trình; chạy nhúng trong Studio hoặc cửa sổ riêng; **thu nhỏ/đóng xuống khay hệ thống vẫn chạy nền**, mở lại Studio vẫn theo dõi / dùng tiếp / tắt được tool đang chạy.
- **Multi-Chrome Google Flow**: mỗi profile là một thư mục `--user-data-dir` riêng (cookie/session độc lập), mở từng profile hoặc hàng loạt có delay, xếp cửa sổ dạng lưới, mở tab mới, đổi tên, xóa. Khung Flow nhúng **ẩn thanh địa chỉ/link với tài khoản khách** (chỉ Admin thấy URL) để tránh lộ link công cụ. Tuỳ chọn mở bằng cửa sổ Chrome riêng bên ngoài **chỉ hiển thị và dùng được với tài khoản Admin**; khách chỉ mở Flow trong tool.
- **Tài khoản Google tự động đăng nhập Flow** (Admin → *Tài khoản Google*): lưu danh sách tài khoản Google (kèm khóa TOTP nếu bật 2FA), bật/tắt từng tài khoản. Khi khách mở một profile Flow **chưa đăng nhập Google**, app chọn **ngẫu nhiên** một tài khoản đang bật rồi tự điền email → mật khẩu → mã 2FA trên trang đăng nhập Google, có thanh trạng thái ngay trên khung Flow. Chế độ online đồng bộ danh sách từ server (`adm_google_accounts_*` / `lic_google_accounts`).
- **Gói cước & lượt dùng**: 6 gói (Trải nghiệm → Vĩnh viễn), lượt dùng tự reset lúc 00:00, tự khóa khi hết hạn và hiện bảng giá, nhập mã mới thì **cộng dồn** hạn dùng.
- **Admin Dashboard**: tạo mã `MRTHIEN-XXXX-XXXX-XXXX`, quản lý key (gia hạn, khóa, reset HWID, xuất CSV), sửa giá / lượt dùng, cài đặt thanh toán, đổi mật khẩu, **xác thực 2 lớp (2FA/TOTP)**, nhật ký.
- **Khóa máy HWID**: UUID Mainboard + CPU ProcessorId + Serial ổ cứng + Serial Mainboard → SHA-256. Sai máy → popup cảnh báo + nút mở Zalo Admin `0941615312` + copy HWID.

## 1. Cài đặt

Yêu cầu: Windows 10/11, Node.js 20 trở lên.

```powershell
npm install
```

> **Lưu ý với Node.js 24+:** nếu `npm run dev` báo *"Electron failed to install correctly"*, gói `extract-zip` đã dừng giữa chừng khi giải nén Electron. Sửa bằng cách giải nén thủ công từ cache:
>
> ```powershell
> $zip = Get-ChildItem "$env:LOCALAPPDATA\electron\Cache" -Recurse -Filter "electron-v33*-win32-x64.zip" | Select-Object -First 1
> Expand-Archive -LiteralPath $zip.FullName -DestinationPath ".\node_modules\electron\dist" -Force
> Set-Content -NoNewline -Path ".\node_modules\electron\path.txt" -Value "electron.exe"
> ```

## 2. Chèn logo thương hiệu

Hiện có một **logo tạm** (huy hiệu cam "MT"). Để dùng logo thật *Huy hiệu thương hiệu video AI Mr.Thiên.png*:

```powershell
npm run icon -- -Source "D:\đường\dẫn\Huy hiệu thương hiệu video AI Mr.Thiên.png"
```

Lệnh này chép logo vào `src/assets/logo.png` và sinh `build/icon.png` + `build/icon.ico` (icon file cài đặt, thanh tiêu đề, Sidebar, màn hình đăng nhập). Nên dùng ảnh vuông, nền trong suốt, từ 512×512 trở lên.

## 3. Chạy thử

```powershell
npm run dev
```

- **Admin mặc định:** `admin` / `Admin@123` (tab *Đăng nhập Admin*). **Hãy đổi mật khẩu ngay** tại Admin Dashboard → Tài khoản.
- Thử luồng khách hàng: Admin → *Tạo mã* → copy mã → *Đăng xuất* → dán mã vào tab *Kích hoạt License*.
- Chạy với thư mục dữ liệu riêng (portable / thử nghiệm): `$env:MRTHIEN_DATA_DIR="D:\StudioData"; npm run dev`

## 4. Build file cài đặt `.exe`

```powershell
npm run build
```

Kết quả: `release\1.0.0\MrThien-Studio-AI-Setup-1.0.0.exe` (bộ cài NSIS, cho chọn thư mục cài, tạo shortcut Desktop / Start Menu).

## 5. Trước khi phát hành — BẮT BUỘC

1. **Đổi 2 chuỗi bí mật** (mã cũ sẽ mất hiệu lực, nên đổi trước khi bán mã đầu tiên):
   - `KEY_SECRET` trong [electron/services/license.service.ts](electron/services/license.service.ts) — khóa ký mã kích hoạt.
   - `STORE_SECRET` trong [electron/database/db.ts](electron/database/db.ts) — khóa mã hóa file dữ liệu.
2. **Cập nhật thông tin chuyển khoản** tại Admin Dashboard → Cài đặt (mặc định đang là "Chưa cập nhật").
3. Đổi mật khẩu Admin mặc định.
4. Tool Admin (tạo mã) nên giữ trên máy của bạn. Bản giao cho khách vẫn có màn hình Admin, được bảo vệ bằng mật khẩu Admin của máy đó.

## 6. Cơ chế bản quyền (quan trọng)

Ứng dụng chạy **offline** (không cần server):

- Mỗi mã chứa *gói cước + số seri + chữ ký HMAC*, nên máy khách tự kiểm tra được mã thật/giả mà không cần kết nối mạng. Phần đầu mã được làm nhiễu nên nhìn mã không đoán được gói.
- **Khuyên dùng: tạo mã gắn sẵn HWID khách.** Khách gửi Mã máy (HWID) qua Zalo → Admin dán vào ô *Gắn sẵn HWID khách* khi tạo mã → mã đó **chỉ kích hoạt được trên đúng máy ấy**. Nhập trên máy khác sẽ bật popup cảnh báo bảo mật.
- Mã **không** gắn HWID sẽ khóa vào máy đầu tiên kích hoạt nó, nhưng việc khóa này chỉ được ghi trên máy đó. Không có server thì máy B không biết mã đã được dùng trên máy A, nên **mã không gắn HWID có thể dùng chung cho nhiều máy**. Mã dùng thử thì có thể chấp nhận, mã trả phí thì nên gắn HWID.
- Các thao tác Gia hạn / Khóa / Reset HWID trong Admin chỉ áp dụng cho dữ liệu **trên máy đang mở Admin**. Khi khách đổi máy hoặc cần gia hạn: tạo mã mới gắn HWID mới của khách.
- Có chống gian lận khi chép thư mục dữ liệu sang máy khác (HWID không khớp → bị chặn) và khi chỉnh lùi đồng hồ Windows.
- Toàn bộ kiểm tra license và trừ lượt nằm ở main process (Electron). Giao diện không thể tự bỏ qua bước này.

Muốn quản lý tập trung (khóa/gia hạn từ xa, chặn dùng chung mã) thì bật **server license** ở mục 6b.

## 6b. Server license online (Supabase)

Khi app có file `license-server.json` lúc build, mọi kiểm tra bản quyền sẽ chạy trên server:

- Mỗi mã chỉ dùng được trên **1 máy** (HWID ghi trên server) và **1 phiên**. Đăng nhập lại ở nơi khác thì phiên cũ bị đá ra.
- Admin **gia hạn / khóa / reset HWID / reset lượt / xóa** có hiệu lực trên máy khách ngay lần đồng bộ kế tiếp (tối đa 5 phút, hoặc ngay khi khách bấm chạy tool).
- Lượt dùng/ngày được đếm trên server theo giờ Việt Nam, reset lúc 00:00. Khách không thể "lách" bằng cách xóa dữ liệu hay cài lại app.
- Nhập mã mới khi đang dùng thì cộng dồn ngày như bản offline. Mã cũ chuyển sang trạng thái *Đã gộp (gia hạn)*.
- Mất mạng: khách vẫn dùng tiếp tối đa **6 giờ**. Lượt dùng được ghi nợ rồi gửi lên khi có mạng lại. Quá 6 giờ thì app tạm khóa.
- Bảng giá, Zalo, thông tin chuyển khoản và phân quyền chỉnh trong Admin được lưu trên server, áp dụng cho mọi máy.
- Admin đăng nhập bằng **mật khẩu Admin server** (≥ 10 ký tự) hoặc **Master Key Vĩnh viễn**. Sai 10 lần trong 15 phút thì máy đó bị khóa đăng nhập 15 phút.
- Khi bật **2FA**, sau khi nhập đúng mật khẩu Admin sẽ phải nhập thêm mã 6 số từ ứng dụng Authenticator. Sau khi qua 2FA, server cấp **phiên Admin** (token sống 12 giờ, gắn với máy đang đăng nhập) — xem mục 6e.

### Triển khai (khoảng 10 phút, gói Supabase miễn phí là đủ)

1. Tạo project tại https://supabase.com (chọn region Singapore cho nhanh).
2. Vào **SQL Editor → New query**, dán toàn bộ `server/supabase/schema.sql` rồi bấm **Run**. Project đã chạy `schema.sql` từ trước: chỉ cần dán các file bổ sung còn thiếu trong `server/supabase/` rồi Run — `002_tools.sql`, `003_tool_keys.sql`, `004_admin_2fa.sql`, và **`005_google_accounts.sql`** (tài khoản Google tự động đăng nhập Flow, xem mục 6f), **`006_tool_accounts.sql`** (tài khoản công cụ tự động đăng nhập trong Flow).
3. Đặt mật khẩu Admin server, chạy riêng trong SQL Editor:
   ```sql
   select public.lic_setup_admin('MatKhauAdminCuaBan@2026');
   ```
4. Vào **Project Settings → API Keys**. Copy **Project URL** và **Publishable key** (hoặc *anon key* kiểu cũ). **Không dùng secret / service_role key.**
5. Copy `license-server.example.json` thành `license-server.json` (cùng thư mục với `package.json`), rồi điền:
   ```json
   { "url": "https://abcxyz.supabase.co", "anonKey": "sb_publishable_..." }
   ```
6. Build lại: `npm run build`. Bản cài mới sẽ chạy chế độ ONLINE. Sidebar và màn hình đăng nhập hiển thị "Bản quyền: Online".

Ghi chú bảo mật:

- Publishable/anon key được nhúng trong app, đó là thiết kế bình thường của Supabase. Key này **chỉ** gọi được các hàm `lic_*` / `adm_*`. Mọi bảng đều bật RLS và bị thu hồi quyền truy cập trực tiếp. Hàm `adm_*` luôn đòi phiên Admin / mật khẩu Admin / Master Key Vĩnh viễn.
- Bản đã đóng gói bỏ qua biến môi trường, nên khách không thể trỏ app sang server giả.
- Mã tạo ở chế độ offline **không** tồn tại trên server. Chuyển sang online thì cần tạo mã mới cho khách.
- Muốn đổi mật khẩu Admin server: dùng Admin → Tài khoản, hoặc chạy lại bước 3 trong SQL Editor (khi quên mật khẩu).

### Chạy thử server tại máy (không cần Supabase)

```powershell
npm run server:test
```
```powershell
npm run server:dev -- --admin=MatKhauAdmin@2026 --data=memory
```

Lệnh đầu chạy 111 bài kiểm tra SQL. Lệnh sau mở server giả lập Supabase (PGlite) tại `http://127.0.0.1:54321`, apikey `dev-anon-key`. Bỏ `--data=memory` nếu muốn giữ dữ liệu trong `server/.pgdata`. Rồi chạy app ở chế độ dev trỏ vào server đó:

```powershell
$env:MRTHIEN_LICENSE_URL='http://127.0.0.1:54321'; $env:MRTHIEN_LICENSE_KEY='dev-anon-key'; npm run dev
```

## 6c. Tự cập nhật

App tự kiểm tra bản mới khi mở và sau đó mỗi 4 giờ. Có bản mới thì app tải ngầm, rồi hiện thông báo **"Bản mới đã sẵn sàng — Cập nhật ngay"**. Thêm vào đó, ngay khi phát hiện bản mới, **thanh tiêu đề trên cùng luôn hiện huy hiệu nhỏ**: *“Đang tải bản mới v… %”* (đang tải) và *“Bản mới v… — Cập nhật ngay”* (đã sẵn sàng, bấm vào là cài) — huy hiệu vẫn nhìn thấy khi đang mở khung Google Flow hay tool nhúng. Nếu khách không bấm, bản mới sẽ tự cài khi khách tắt app. Dữ liệu của khách (tool, profile Chrome, đăng nhập) được giữ nguyên.

**Bắt buộc cập nhật:** khi phát hành với `--mandatory`, mọi máy đang dùng bản cũ sẽ bị khóa chức năng và chỉ còn nút **Cài đặt & khởi động lại**. Dùng khi bản cũ có lỗi nghiêm trọng.

File cập nhật được lưu trên **GitHub Releases** (miễn phí, mỗi file tối đa 2 GB). Supabase Storage gói Free chỉ cho file tối đa 50 MB, trong khi bộ cài nặng khoảng 82 MB, nên không dùng được.

### Thiết lập một lần

1. Tạo repo **Public** trên GitHub, ví dụ `mrthien-studio-releases`. Repo này chỉ chứa file phát hành, **không đưa mã nguồn lên**. Repo phải Public thì máy khách mới tải được mà không cần đăng nhập.
2. Trong `license-server.json`, sửa `updateUrl` thành:
   `https://github.com/<tên-tài-khoản>/mrthien-studio-releases/releases/latest/download`
3. Tạo token tại GitHub → Settings → Developer settings → **Fine-grained tokens**:
   - Repository access: chỉ chọn repo phát hành.
   - Permissions → **Contents: Read and write**.

   Giữ token này cho riêng bạn, không đưa vào mã nguồn.
4. Chạy `npm run build` rồi gửi bộ cài này cho khách **một lần**. Các bản đã cài trước khi có `updateUrl` không tự cập nhật được.

### Mỗi lần phát hành bản mới

1. Tăng `"version"` trong `package.json`, ví dụ `1.0.0` lên `1.0.1`. Bản mới phải có số lớn hơn bản cũ.
2. Build:
   ```powershell
   npm run build
   ```
3. Phát hành:
   ```powershell
   $env:GITHUB_TOKEN = "github_pat_..."; npm run release -- --notes="Sửa lỗi mở Chrome, thêm tool mới"
   ```
   Thêm `--mandatory` nếu muốn bắt buộc mọi máy lên bản này. Dùng `--min=1.0.1` để đặt phiên bản tối thiểu cụ thể.

Script đẩy bộ cài, `.blockmap`, `policy.json` và `latest.yml` lên một release nháp. Đủ file rồi mới công bố, nên máy khách không bao giờ tải phải bản thiếu file. Lần cập nhật sau, app chỉ tải phần đã thay đổi (blockmap), không tải lại cả 82 MB.

Lần đầu tiên kho phát hành chưa có release nào thì `latest.yml` trả 404; app tự hiểu là **đang dùng bản mới nhất**, không báo lỗi. Sau khi chạy `npm run release` lần đầu, các bản sau sẽ tự cập nhật bình thường. Lưu ý `updateUrl` trong `license-server.json` phải trỏ đúng owner/repo thật (hiện tại là `Thien-VNPT-CGO/mrthien-studio-releases`), và bản đã cài trước khi sửa `updateUrl` cần cài lại thủ công một lần.

> Bộ cài chưa có chữ ký số (code signing) nên Windows SmartScreen có thể cảnh báo khi cài lần đầu. Việc tự cập nhật vẫn chạy bình thường.

## 6d. Kho tool tập trung

Admin đăng tool một lần, **mọi máy khách** tự thấy tool đó. Tính năng này cần chế độ online.

- Thông tin tool (tên, mô tả, icon, gói tối thiểu, mã SHA-256) lưu trên Supabase, trong bảng `lic_tools`.
- File tool lưu trên GitHub Releases của repo phát hành, trong release `tools`. Release này là prerelease nên không ảnh hưởng tới kênh tự cập nhật.
- Máy khách chỉ tải file khi chạy lần đầu. Sau khi tải, app kiểm tra SHA-256: file bị sửa hoặc tải lỗi thì **không chạy** và **không trừ lượt**.
- Tool có "Gói tối thiểu" vẫn hiện với khách gói thấp hơn, nhưng bị khóa và có nút "Nâng cấp". Khách đó không nhận được link tải.
- Mỗi lần chạy trừ 1 lượt như tool thường.
- Admin đăng file mới cho một tool: máy khách thấy "Có bản mới" và tự tải lại ở lần chạy sau.
- Admin gỡ tool: tool biến mất khỏi mọi máy và thư mục của nó bị xóa ở lần đồng bộ tiếp theo. Khách bấm "Đồng bộ", hoặc app tự đồng bộ 5 phút một lần.

### Thiết lập một lần

1. **Project Supabase đã chạy `schema.sql` trước đây:** mở SQL Editor, dán toàn bộ [server/supabase/002_tools.sql](server/supabase/002_tools.sql) rồi bấm Run. Project mới thì `schema.sql` đã gồm sẵn phần này.
2. Dùng lại token GitHub ở mục 6c (Fine-grained, **Contents: Read and write** trên repo phát hành).
3. Mở app → **Admin Dashboard → Kho tool** → dán token vào ô "Đăng tool lên GitHub" → **Lưu**. Token chỉ lưu trên máy Admin, trong file dữ liệu đã mã hóa.

### Đăng tool

**Kho tool → Đăng tool mới** → chọn file:
- Tool chỉ có 1 file: chọn `.exe`.
- Tool cần dll hoặc thư mục dữ liệu: nén **cả thư mục** thành `.zip`, rồi chọn file `.exe` cần chạy bên trong.

Sau đó điền tên, danh mục, gói tối thiểu, rồi bấm **Đăng tool**. Mỗi file tối đa 2 GB. Tool trên máy khách nằm tại `%APPDATA%\mr-thien-studio-ai\data\managed_tools\`.

### Kho key tool (tool mua cần key riêng)

Dùng cho tool của bên thứ ba mà mỗi máy cần một key. Bạn mua đủ key; Studio tự cấp cho mỗi khách một key riêng.

1. Project đã chạy `002_tools.sql`: dán [server/supabase/003_tool_keys.sql](server/supabase/003_tool_keys.sql) vào SQL Editor rồi Run.
2. Khi đăng hoặc sửa tool, tick **"Tool cần key riêng cho từng khách"** và ghi hướng dẫn nhập key.
3. Ở danh sách Kho tool, bấm biểu tượng chìa khóa, dán các key đã mua (mỗi dòng 1 key). Key trùng được bỏ qua.
4. Lần đầu khách chạy tool, Studio cấp 1 key còn trống và hiện cửa sổ có nút **Copy**. Khách xem lại bằng nút **Xem key** trên thẻ tool.
5. Kho hết key thì khách nhận thông báo "tạm hết key" và **không bị trừ lượt**. Admin thấy số key trống ngay trên danh sách.
6. Khách gia hạn bằng mã mới thì giữ nguyên key cũ. Khách hết hạn hoặc bị khóa được đánh dấu đỏ; bấm **Thu hồi** để đưa key về kho. Nếu key của nhà cung cấp bị khóa theo máy, nhớ reset key đó bên nhà cung cấp trước khi cấp cho người khác.

### Chạy nền & khay hệ thống (tool .exe)

- **Thu nhỏ / đóng cửa sổ Studio** (nút thu nhỏ hoặc nút X): Studio ẩn xuống **khay hệ thống** (góc phải thanh taskbar), không thoát hẳn. Tool đang chạy (kể cả tool đang nhúng trong Studio) **tiếp tục chạy nền**; bấm đúp biểu tượng khay hoặc chuột phải → **Mở Studio** để hiện lại.
- **Chuột phải biểu tượng khay → Thoát hẳn Studio (tool vẫn chạy)**: Studio thoát hẳn, các tool đang nhúng được tách ra cửa sổ riêng và **tool vẫn tiếp tục chạy**. Lần sau mở lại Studio, app đọc `running-tools.json` kiểm tra PID + tên file `.exe` còn sống, hiện lại trạng thái **Đang chạy** để bạn có thể bấm **Vào Studio** (nhúng lại cửa sổ tool vào Studio) hoặc **Tắt** tiến trình. Tool tự thoát ở ngoài thì Studio tự cập nhật trạng thái (kiểm tra mỗi 5 giây).
- Chuyển sang trang khác trong Studio (Google Flow, Gói cước, Admin…): cửa sổ tool nhúng được ẩn đi nhưng tiến trình vẫn chạy nền; quay lại **Kho Tool AI** để dùng tiếp.
- Lưu ý: mỗi lúc chỉ nhúng **1 tool** trong Studio; chạy tool khác thì tool cũ tự tách ra cửa sổ riêng (vẫn chạy). Tool `.exe` là ứng dụng giao diện nên không có chế độ chạy ẩn hoàn toàn không cửa sổ. Nếu mất biểu tượng khay (hiếm), mở lại app lần nữa để hiện cửa sổ Studio.

## 6e. Xác thực 2 lớp (2FA) cho Admin

Áp dụng cho **cả offline và online** (tab *Đăng nhập Admin*):

- Chuẩn **TOTP (RFC 6238)**: khóa bí mật Base32, HMAC-SHA1, mã 6 số, chu kỳ 30 giây, chấp nhận lệch ±1 bước (khoảng 30 giây). Dùng ứng dụng bất kỳ như Google Authenticator, Authy, Microsoft Authenticator.
- **Bật 2FA:** Admin Dashboard → **Tài khoản → Xác thực 2 lớp (2FA)** → **Bật xác thực 2 lớp** → quét mã QR (hoặc nhập khóa thủ công) → nhập mã 6 số để xác nhận. Sau khi bật, app hiển thị **8 mã khôi phục** dạng `XXXX-XXXX` — **chỉ hiện 1 lần**, hãy lưu nơi an toàn.
- **Đăng nhập:** sau khi đúng mật khẩu, app hỏi thêm mã 6 số. Mất thiết bị thì nhập 1 mã khôi phục (mỗi mã dùng được 1 lần) vào cùng ô đó.
- **Tắt 2FA:** cần nhập mã 2FA hoặc mã khôi phục còn hiệu lực để xác nhận.
- Mã TOTP đã dùng không thể dùng lại (chống replay). Sai mã 10 lần trong 15 phút sẽ bị khóa đăng nhập tạm thời.
- Đổi mật khẩu Admin khi đang dùng phiên 2FA / Master Key: vẫn phải nhập đúng mật khẩu hiện tại. Đổi mật khẩu xong, các phiên Admin khác (trên máy khác) bị hủy; phiên hiện tại vẫn tiếp tục dùng được.
- **Online:** khóa bí mật TOTP và mã khôi phục (băm SHA-256) lưu trong bảng `lic_config` trên server; phiên Admin là token `adm1....` sống 12 giờ, gắn HWID máy đăng nhập, lưu trong dữ liệu đã mã hóa của app. Đăng xuất sẽ hủy token trên server.
- **Master Key Vĩnh viễn** (online) là khóa khôi phục tối cao: vẫn đăng nhập Admin được khi đã bật 2FA mà không cần mã TOTP — dùng khi mất cả điện thoại lẫn mã khôi phục.
- **Offline:** khóa bí mật và mã khôi phục (băm SHA-256) lưu trong `studio.db` (mã hóa AES-256-GCM); mã 6 số được kiểm tra ngay trong main process bằng `node:crypto`, không cần cài thêm module nào.
- Quên/khôi phục online khi mất hết: chạy lại `select public.lic_setup_admin('MatKhauMoi@2026');` trong SQL Editor (đặt lại mật khẩu, **không** tự tắt 2FA — nếu vẫn còn mã khôi phục hoặc Master Key thì dùng để đăng nhập rồi tắt 2FA trong Admin; nếu mất hết, chạy thêm `update public.lic_config set totp_enabled = false, totp_secret = null, totp_recovery = '[]'::jsonb, totp_last_step = null where id = 1;`).
- **Offline:** nếu mất cả thiết bị Authenticator lẫn 8 mã khôi phục thì không có cách khôi phục từ xa (dữ liệu nằm trên máy và đã mã hóa) — vì vậy hãy lưu mã khôi phục cẩn thận. Có thể tạo bộ mã khôi phục mới bằng cách tắt rồi bật lại 2FA khi vẫn còn mã cũ.

## 6f. Tài khoản Google tự động đăng nhập Google Flow

Áp dụng cho **cả offline và online** (Admin Dashboard → tab **Tài khoản Google**):

- Admin lưu danh sách tài khoản Google: email, mật khẩu, **khóa bí mật TOTP** (Base32, 16–64 ký tự — điền nếu tài khoản Google có bật 2FA), **tài khoản công cụ** (`toolUsername` / `toolPassword`, tuỳ chọn — dùng để tự đăng nhập màn hình “XÁC THỰC TRUY CẬP” của công cụ bên trong Google Flow; để trống cả hai thì dùng email/mật khẩu Google), ghi chú, bật/tắt. Xem thống kê số lần dùng tự động / lần dùng gần nhất / lỗi gần nhất trên máy đang mở Admin.
- Khi khách mở một profile **Google Flow** (khung nhúng `WebContentsView`) mà profile đó **chưa có phiên đăng nhập Google**: app chọn **ngẫu nhiên** một tài khoản đang bật (có mật khẩu) rồi tự đăng nhập bằng **Google Chrome thật** trên máy (vì Google chặn đăng nhập trong trình duyệt nhúng/Electron với thông báo *“Trình duyệt hoặc ứng dụng này có thể không an toàn”*). App mở một cửa sổ Chrome riêng của profile (thư mục dữ liệu `chrome_login\<id>`), tự điền email → mật khẩu → mã 2FA TOTP (nếu có khóa TOTP; Google đang mặc định phương thức khác thì tự chọn *Thử cách khác → Ứng dụng xác thực*), chờ Google chuyển về Flow rồi **chuyển cookie phiên sang khung Flow nhúng** và tải lại Flow — khung Flow đã đăng nhập. Cửa sổ Chrome hiện ra để nếu Google yêu cầu captcha / xác minh thiết bị thì người dùng xử lý ngay trong đó, sau đó app tự tiếp tục. Profile đã có phiên Google thì **giữ nguyên**, không đăng nhập lại. Thanh trạng thái ngay trên khung Flow hiển thị tiến trình / thành công / lỗi. Nếu máy chưa cài Google Chrome, app thử cách cũ (bấm nút đăng nhập ngay trong khung Flow) và báo lỗi rõ ràng nếu Google chặn. Nếu danh sách **Tài khoản Google** đang trống (hoặc tắt hết), khung Flow báo ngay *“Chưa có tài khoản Google nào được bật…”* trên thanh trạng thái thay vì im lặng.
- Các lần mở profile sau dùng lại thư mục Chrome của profile nên Google nhớ thiết bị, đăng nhập nhanh hơn. Nhiều profile mở cùng lúc sẽ đăng nhập lần lượt (mỗi lúc 1 cửa sổ Chrome).
- Đây là cơ chế **best-effort**: Google thay đổi giao diện đăng nhập, captcha, xác minh thiết bị hoặc chặn "trình duyệt không an toàn" bất kỳ lúc nào — khi đó khung Flow báo lỗi màu đỏ để người dùng **đăng nhập thủ công** trong khung. Tự động điền mật khẩu có thể **không đúng Điều khoản sử dụng của Google** — hãy dùng tài khoản chuyên dụng, bật 2FA và chấp nhận rủi ro tài khoản bị Google khóa.
- **Tự đăng nhập công cụ bên trong Flow:** khi trang công cụ (`.../tool/...`) hiện màn hình **“XÁC THỰC TRUY CẬP – ALL IN ONE STUDIO”** (ô TÊN ĐĂNG NHẬP / MẬT KHẨU), app tìm iframe công cụ rồi tự điền **tài khoản công cụ** đã khai báo (ưu tiên tài khoản Google mà khung Flow vừa dùng; nếu tài khoản đó để trống phần công cụ thì dùng tài khoản công cụ của tài khoản khác đang bật; cuối cùng mới dùng email/mật khẩu Google) và bấm **ĐĂNG NHẬP**. Đăng nhập thành công: thanh trạng thái báo *“Đã tự động đăng nhập công cụ”*. Sai tài khoản: công cụ hiện *“Sai tên đăng nhập hoặc mật khẩu.”* và thanh trạng thái báo lỗi màu đỏ (không thử lặp vô hạn, không bấm “TRẢI NGHIỆM BẢN DEMO”). Công cụ không lưu phiên nên mỗi lần tải lại trang công cụ app tự điền lại.
- **Lưu ý bảo mật:** mật khẩu Google là dữ liệu nhạy cảm. Offline: lưu trong `studio.db` (mã hóa AES-256-GCM, khóa `STORE_SECRET`). Online: lưu trong `lic_config.google_accounts` trên Supabase; khi khách kích hoạt hợp lệ (đúng mã + HWID + token phiên, chưa hết hạn), app khách được gọi `lic_google_accounts` để nhận **các tài khoản đang bật** nhằm tự điền. Vì vậy chỉ nên dùng tài khoản Google phụ/chuyên dụng, không dùng tài khoản chính của bạn.
- **Online:** đồng bộ danh sách tự động khi mở Flow (tối đa 1 phút gọi lại 1 lần) và sau khi đăng nhập/kích hoạt; Admin sửa danh sách → lưu ngay trên server qua `adm_google_accounts_set` (`adm_google_accounts_list` để xem). Project Supabase cũ: chạy [server/supabase/005_google_accounts.sql](server/supabase/005_google_accounts.sql) và [server/supabase/006_tool_accounts.sql](server/supabase/006_tool_accounts.sql) (giữ thêm trường tài khoản công cụ).
- **Offline:** lưu cục bộ trong `studio.db` trên máy Admin; máy khách cài riêng sẽ không có danh sách này.

## 6g. Chế độ chỉ hiển thị khung Flow (Toàn màn hình)

- Trong **Không gian Flow**, mọi trang công cụ của Google Flow (`.../tool/...`) đều được **cắt bỏ các rìa** (thanh trên, thanh bên, thanh chat, dòng miễn trừ, thanh tài khoản Google) — chỉ giữ lại đúng khung công cụ phủ kín khung xem (giống ảnh khung công cụ).
- Bấm nút **Toàn màn hình** trên thanh tab để app ẩn thêm **thanh bên + thanh trên + thanh tab + thanh điều hướng của app** — chỉ còn khung Google Flow phủ kín cửa sổ.
- Muốn thoát chế độ Toàn màn hình, bấm **Thoát toàn màn hình** ở thanh tiêu đề trên cùng (cạnh logo). Đóng hết khung Flow cũng tự thoát chế độ này.
- Mức thu phóng mặc định của mỗi khung Flow là **80%** (nút phần trăm trên thanh điều hướng để đặt lại về 80%, hoặc dùng dấu − / + để chỉnh).

## 7. Dữ liệu được lưu ở đâu

`%APPDATA%\mr-thien-studio-ai\data\`

- `studio.db` — dữ liệu (tool, profile, license, key, nhật ký), **mã hóa AES-256-GCM**. Nếu file bị sửa tay, app sẽ đổi tên nó thành `.corrupt-*` và khởi tạo lại.
- `running-tools.json` — danh sách PID tool `.exe` đang chạy (để theo dõi/tắt/nhúng lại sau khi mở lại Studio).
- `chrome_login\{id}\` — dữ liệu Chrome thật dùng để tự động đăng nhập Google cho profile (xóa khi xóa profile).
- `chrome_profiles\{id}\` — dữ liệu Chrome riêng của từng profile.

## 8. Cấu trúc dự án

```text
electron/
  main.ts                  # Cửa sổ, IPC, kiểm tra quyền, reset lượt 00:00
  preload.ts               # window.api (contextIsolation + sandbox)
  database/db.ts           # Kho JSON mã hóa AES-256-GCM, Admin mặc định
  services/
    hwid.service.ts        # HWID qua PowerShell CIM + SHA-256
    license.service.ts     # OFFLINE: mã ký HMAC, kích hoạt, cộng dồn, lượt dùng, admin
    license.remote.ts      # ONLINE: gọi RPC Supabase, đồng bộ, ân hạn mất mạng
    license.provider.ts    # Chọn chế độ offline/online theo license-server.json
    totp.service.ts        # Sinh/kiểm tra mã 2FA (TOTP RFC 6238) + mã khôi phục (offline)
    google-accounts.service.ts # Làm sạch/kiểm tra/chọn ngẫu nhiên tài khoản Google
    google-login.service.ts    # Tự động đăng nhập Google cho khung Flow nhúng
    google-login.scripts.ts    # Script điền form đăng nhập Google (dùng chung Electron + Chrome)
    chrome-login.service.ts    # Đăng nhập Google bằng Chrome thật rồi chuyển cookie phiên vào khung Flow
    server-config.ts       # Đọc cấu hình server + nguồn cập nhật
    updater.service.ts     # Tự cập nhật (electron-updater), bắt buộc cập nhật
    launcher.service.ts    # Chạy / dừng tool .exe (taskkill /T), lưu PID để theo dõi sau khi mở lại Studio
    catalog.service.ts     # Kho tool tập trung: đẩy lên GitHub, tải + kiểm tra SHA-256, giải nén
    flow-view.service.ts   # Google Flow nhúng trong app (WebContentsView)
    chrome.service.ts      # Multi-profile Chrome, mở hàng loạt, xếp lưới
shared/types.ts            # Kiểu dữ liệu dùng chung
src/
  App.tsx, main.tsx, index.css
  components/              # Titlebar, Sidebar, Topbar, ToolCard, Modal, TwoFactorSection, HwidWarningModal...
  pages/                   # LoginActivation, ToolHub, ChromeFlow, Pricing, AdminPanel
scripts/prepare-logo.ps1   # Sinh logo / icon.png / icon.ico
server/
  supabase/schema.sql      # Toàn bộ server license (bảng + hàm RPC) cho Supabase
  dev-server.mjs           # Server giả lập Supabase tại máy (PGlite)
  supabase/002_tools.sql   # Bổ sung kho tool cho project đã chạy schema.sql
  supabase/003_tool_keys.sql # Bổ sung kho key tool
  supabase/004_admin_2fa.sql # Bổ sung 2FA (TOTP) + phiên Admin cho project đã chạy schema.sql
  supabase/005_google_accounts.sql # Bổ sung tài khoản Google tự động đăng nhập Flow
  supabase/006_tool_accounts.sql # Bổ sung tài khoản công cụ bên trong Flow (toolUsername/toolPassword)
  test-server.mjs          # 113 bài kiểm tra SQL (gồm 2FA và tài khoản Google/công cụ)
license-server.example.json # Mẫu cấu hình bật chế độ online + tự cập nhật
scripts/publish-update.mjs # Phát hành bản cập nhật lên GitHub Releases
```
