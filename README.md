# Document Management System

DMS là ứng dụng React với AWS serverless backend để quản lý tài liệu, phiên bản, quyền chia sẻ và lịch sử thao tác.

## Workspace

- `frontend/`: React, TypeScript, Vite.
- `aws/functions/`: Lambda handlers và domain logic.
- `aws/infrastructure/`: AWS CDK.
- `contracts/`: OpenAPI và schema dùng chung.
- `docs/`: data model và quyết định kỹ thuật.
- `sample-data/`: dữ liệu giả lập, không chứa thông tin thật.

## Lệnh chính

```bash
npm install
npm run dev
npm run lint
npm run typecheck
npm test
npm run build
npm run cdk:synth
```

Đọc `instruction.md` trước khi thay đổi code và cập nhật `analysis_plan.md` khi hoàn thành một hạng mục.

## Triển khai AWS dev với cảnh báo bảo mật

```powershell
cd aws/infrastructure
npx cdk deploy -c environment=dev -c alertEmail=<email-canh-bao>
```

Sau khi deploy, mở email AWS gửi tới địa chỉ cảnh báo và chọn **Confirm subscription**. Có thể dùng biến môi trường `DMS_ALERT_EMAIL` thay cho CDK context để không lưu địa chỉ email trong lịch sử lệnh.

## Tổng quan

DMS giải quyết các nhu cầu quản lý tài liệu nội bộ của doanh nghiệp:

- Lưu trữ tài liệu tập trung, không công khai trên Internet.
- Phân quyền tải lên, xem và chia sẻ theo vai trò và phòng ban.
- Xử lý file tải lên bất đồng bộ, tự động quét mã độc từng file.
- Ghi lịch sử thao tác theo kiểu chỉ thêm, không sửa hoặc xóa.

Ứng dụng dùng nội bộ nên không có chức năng tự đăng ký; tài khoản do quản trị viên cấp.

## Kiến trúc hệ thống

![Sơ đồ kiến trúc DMS trên AWS](docs/images/architecture.png)

### Luồng hoạt động

Số bước tương ứng với số trên sơ đồ.

| Bước | Mô tả |
| --- | --- |
| 1–2 | Người dùng truy cập web qua CloudFront; CloudFront lấy giao diện từ Frontend Bucket. |
| 3–4 | Giao diện gọi API Gateway; Cognito Authorizer xác thực JWT. |
| 5–7 | API Gateway chuyển request đến Lambda. Core API Lambdas truy vấn và ghi dữ liệu; Intent Lambdas tạo presigned URL và ghi metadata vào DynamoDB. |
| 8 | Trình duyệt tải file lên QuarantineBucket bằng presigned URL. |
| 9–11 | GuardDuty quét file và phát kết quả; EventBridge kích hoạt Upload Processor. |
| 12–13 | Upload Processor đọc file và tag kết quả quét, kiểm tra file rồi cập nhật trạng thái trong DynamoDB. |
| 14 | File an toàn được sao chép sang DocumentsBucket. |
| 15–17 | Log và lỗi được ghi vào CloudWatch; alarm gửi email cảnh báo qua SNS. |

### Dịch vụ AWS

| Dịch vụ | Vai trò |
| --- | --- |
| Amazon CloudFront | Phân phối giao diện React từ S3 qua HTTPS |
| Amazon Cognito | User pool, JWT và 3 nhóm quyền |
| Amazon API Gateway | REST API với Cognito Authorizer |
| AWS Lambda | 11 function chạy Node.js 22, ARM64, bật X-Ray |
| Amazon S3 | FrontendBucket, QuarantineBucket (vùng cách ly) và DocumentsBucket (bật versioning) |
| Amazon DynamoDB | Một bảng dùng chung, 4 GSI, on-demand, bật point-in-time recovery |
| Amazon GuardDuty | Malware Protection cho file trong QuarantineBucket |
| Amazon EventBridge | Chuyển kết quả quét của GuardDuty đến Upload Processor |
| Amazon CloudWatch và SNS | Log, metric, alarm và email cảnh báo |
| AWS CDK | Khai báo toàn bộ hạ tầng bằng TypeScript |

### Quyết định thiết kế chính

- **Tải file bằng presigned URL:** file đi thẳng từ trình duyệt đến S3, không qua API Gateway nên không bị giới hạn payload 10 MB. Dung lượng tối đa hiện tại là 25 MB, xem [chính sách file](docs/file-policy.md).
- **Cách ly trước:** mọi file nằm trong QuarantineBucket cho đến khi được kiểm tra và quét xong.
- **DynamoDB một bảng:** các entity dùng chung bảng với khóa tổng hợp, xem [data model](docs/data-model.md).
- **Audit chỉ thêm:** bản ghi audit được tạo với điều kiện `attribute_not_exists` để không ghi đè bản ghi cũ.

## Chuẩn bị môi trường

### Yêu cầu

| Công cụ | Phiên bản | Mục đích |
| --- | --- | --- |
| Node.js | >= 22.12 | Chạy frontend, build Lambda và CDK |
| npm | >= 10 | Quản lý package |
| AWS CLI | 2.x | Cấu hình thông tin truy cập AWS |
| Git | Bất kỳ | Clone repository |

Cần một tài khoản AWS có quyền tạo IAM role, Lambda, API Gateway, S3, DynamoDB, Cognito, CloudFront, EventBridge, GuardDuty, SNS, CloudWatch và tài nguyên CDK bootstrap. AWS CDK CLI đã có trong `devDependencies`, không cần cài global.

### Cài đặt

```bash
git clone https://github.com/thkddev/Document-Management-System.git
cd Document-Management-System
npm install
```

### Bootstrap CDK

Chỉ cần chạy một lần cho mỗi tài khoản và region:

```bash
npx cdk bootstrap aws://<ACCOUNT_ID>/ap-southeast-1
```

Sau đó triển khai theo mục [Triển khai AWS dev với cảnh báo bảo mật](#triển-khai-aws-dev-với-cảnh-báo-bảo-mật).

### Cấu hình frontend

Sao chép `frontend/.env.example` thành `frontend/.env`, rồi điền giá trị từ CDK output:

| Biến | CDK output |
| --- | --- |
| `VITE_COGNITO_USER_POOL_ID` | `UserPoolId` |
| `VITE_COGNITO_CLIENT_ID` | `UserPoolClientId` |
| `VITE_API_BASE_URL` | `ApiUrl` |

Không commit file `.env`.

## Bảo mật

### Phân quyền theo vai trò

Lambda đọc nhóm Cognito trong JWT để kiểm tra quyền ở backend.

| Nhóm | Quyền chính |
| --- | --- |
| `EMPLOYEE` | Tải lên; xem và tải xuống tài liệu của mình, của phòng ban, được chia sẻ cho phòng ban hoặc phát hành cho toàn bộ nhân viên |
| `DEPARTMENT_ADMIN` | Thêm quyền duyệt chia sẻ, xem audit và phân tích của phòng ban mình |
| `SYSTEM_ADMIN` | Truy cập mọi tài liệu; quản lý người dùng, phòng ban và xem phân tích toàn hệ thống |

### IAM và S3

- Mỗi Lambda có IAM role riêng, được cấp quyền trong [CDK stack](aws/infrastructure/lib/dms-stack.ts).
- Cả ba S3 bucket đều chặn truy cập công khai, bắt buộc SSL và mã hóa SSE-S3.
- Presigned URL tải lên hết hạn sau 15 phút, tải xuống sau 5 phút.
- Object trong QuarantineBucket tự hết hạn sau 7 ngày.

### Quét mã độc

GuardDuty quét file trong prefix `quarantine/` và gắn tag `GuardDutyMalwareScanStatus`. Upload Processor kiểm tra metadata, checksum SHA-256 và chữ ký file, sau đó xử lý theo kết quả quét:

| Kết quả | Trạng thái tài liệu |
| --- | --- |
| `NO_THREATS_FOUND` | `READY`: sao chép sang DocumentsBucket |
| `THREATS_FOUND` | `INFECTED`: không phát hành, ghi audit |
| `UNSUPPORTED`, `ACCESS_DENIED`, `FAILED` | `FAILED`: không phát hành, ghi audit |

File không qua được bước kiểm tra sẽ chuyển sang `REJECTED`.

Xem kết quả tại **GuardDuty → Malware Protection → Protected buckets**, hoặc xem tag của object trong S3.

## Giám sát

### Log

Log của Lambda được giữ 2 tuần ở môi trường dev và 3 tháng ở production. Mở **CloudWatch → Log groups** và tìm theo tiền tố `Dms-dev-`. Truy vấn mẫu cho Logs Insights:

```text
fields @timestamp, @message
| sort @timestamp desc
| limit 50
```

### Cảnh báo

SNS gửi email đến địa chỉ `alertEmail` khi một trong các alarm sau kích hoạt:

| Alarm | Điều kiện |
| --- | --- |
| `UnsafeUploadAlarm` | Có ít nhất 1 file nhiễm mã độc hoặc quét thất bại trong 1 phút |
| `UploadProcessorErrorAlarm` | Upload Processor có ít nhất 1 lỗi trong 5 phút |

Để kiểm tra, mở topic `SecurityAlertTopic` trong SNS, xác nhận subscription có trạng thái **Confirmed**, rồi xem các alarm trong **CloudWatch → Alarms**.

## Tài liệu liên quan

- [Báo cáo workshop](https://thkddev.github.io/aws-internship-report/5-workshop/5.1-workshop-overview/)
- [OpenAPI](contracts/openapi.yaml)
- [Data model](docs/data-model.md)
- [Chính sách file](docs/file-policy.md)
