# Quy ước làm việc cho Agent

- Ngôn ngữ trao đổi với chủ dự án: **tiếng Việt**.
- **Mỗi lần thêm/sửa chức năng phải tăng `version`** trong `package.json` (và `package-lock.json`) rồi commit + push.
- **Sau khi sửa xong, tự động phát hành bản cập nhật luôn** (không cần chờ nhắc):
  1. `npm run typecheck` và `npm run server:test` (nếu có sửa server/SQL) — phải PASS.
  2. `npm run build` — tạo bộ cài trong `release/<version>/` kèm `latest.yml`, `.blockmap`.
  3. `npm run release -- --notes="v<version>: <mô tả thay đổi>"` để đẩy release `v<version>` lên GitHub Releases (kho `Thien-VNPT-CGO/mrthien-studio-releases`), giúp máy khách nhận thông báo cập nhật.
- Token để phát hành lấy từ biến môi trường `GITHUB_TOKEN`; nếu chưa có, có thể đọc credential GitHub đã lưu qua `git credential-manager get` (username `Thien-VNPT-CGO`) — **không in token ra output**.
- Nếu có thay đổi schema Supabase, nhắc chủ dự án chạy file SQL bổ sung trong `server/supabase/` trên SQL Editor.
