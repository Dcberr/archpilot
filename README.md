# ArchPilot

Ứng dụng local-first để thiết kế và phân tích kiến trúc AWS. Mở project để dùng Architecture Studio, duyệt AWS Service Catalog, chỉnh graph và quản lý phiên bản. Dashboard cũng hỗ trợ chỉnh draft JSON.

## Quick start

Yêu cầu Node.js 24, pnpm 10.20.0 và Docker Compose. Nếu dùng Colima, chạy `colima start` trước.

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait db
pnpm db:migrate
pnpm data:publish
pnpm db:seed
pnpm dev:fast
```

Mở [dashboard local](http://127.0.0.1:3000/projects), chọn Alice hoặc Bob, rồi tạo project. PostgreSQL và API dùng cổng host 55432 và 18081. Xem [.env.example](.env.example) để đổi cấu hình local.

## Ước tính chi phí

Trong Architecture Studio, mở **Ước tính chi phí** để xem chi phí theo tháng, nguồn giá, các meter chưa xác định và kịch bản 1× / 2× / 5×. Mặc định dùng bản giá AWS đã xác minh đi kèm source code (`pnpm data:publish`).

Nếu muốn cập nhật giá công khai, chạy `pnpm data:refresh` sau khi cài Python 3 và thư viện `ijson`. Lệnh tải AWS Price List và schema vào `.local/`, kiểm tra candidate rồi phát hành ở PostgreSQL local. Không cần AWS credentials. Dữ liệu thô có thể lớn hơn 1 GB.

## Tích hợp Floci

Trên macOS ARM64, chạy `bash scripts/start-floci.sh` trong terminal riêng. Script tải và kiểm SHA-256 cho Floci 2.7.0 nếu cần. Sau khi emulator đã sẵn sàng, chạy:

```sh
pnpm floci:seed
pnpm dev:integration
```

Đăng nhập bằng test user `alice` hoặc `bob`, mật khẩu local `ArchPilot-Local-02!`. PostgreSQL giữ dữ liệu từng identity. Identity của Floci và local-fast có issuer riêng và tạo project độc lập.

Dừng tiến trình dev/Floci bằng Ctrl+C. `docker compose stop db` dừng database và giữ volume.
