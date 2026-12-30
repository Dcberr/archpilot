type FieldCopy = { label: string; hint?: string; unit?: string };

export const configCopy = new Map<string, FieldCopy>(Object.entries({
  CidrBlock: { label: 'Dải địa chỉ mạng (CIDR)', hint: 'Nhập địa chỉ mạng kèm độ dài tiền tố, ví dụ 10.0.0.0/24.' },
  EnableDnsSupport: { label: 'Phân giải tên DNS trong VPC' },
  EnableDnsHostnames: { label: 'Cấp tên máy chủ DNS' },
  SubnetType: { label: 'Phạm vi truy cập của subnet' },
  RoutesState: { label: 'Trạng thái khai báo tuyến mạng' },
  Routes: { label: 'Danh sách tuyến mạng (JSON)' },
  IngressState: { label: 'Trạng thái khai báo quy tắc lưu lượng vào' },
  SecurityGroupAssociationsState: { label: 'Phạm vi Security Group đã khai báo', hint: 'Chọn Đã biết khi tất cả Security Group gắn với tài nguyên trong thiết kế đã được liệt kê.' },
  TargetMembershipState: { label: 'Phạm vi nhóm máy đích ALB', hint: 'Chọn Đã biết khi mọi nhóm EC2 đích của ALB đã được kết nối trong thiết kế.' },
  IngressRules: { label: 'Quy tắc lưu lượng vào (JSON)' },
  Count: { label: 'Số tài nguyên cùng cấu hình', hint: 'Dùng giá trị lớn hơn 1 khi một nút đại diện cho nhiều tài nguyên giống nhau.' },
  ConnectivityType: { label: 'Kiểu kết nối NAT Gateway' },
  InstanceType: { label: 'Loại máy EC2', hint: 'Ví dụ: t3.micro.' },
  OperatingSystem: { label: 'Hệ điều hành' },
  PublicIpv4Count: { label: 'Số địa chỉ IPv4 công khai', hint: 'Nhập tổng số địa chỉ cho nút EC2 này. Công cụ dùng số địa chỉ và giờ hoạt động để ước tính phí IPv4, trừ khi bạn khai báo tổng số giờ sử dụng IPv4 riêng.' },
  VolumeType: { label: 'Loại ổ đĩa EBS' },
  Size: { label: 'Dung lượng ổ đĩa', unit: 'GiB' },
  Iops: { label: 'Số thao tác I/O mỗi giây (IOPS)' },
  Throughput: { label: 'Thông lượng ổ đĩa', unit: 'MB/giây' },
  Type: { label: 'Loại bộ cân bằng tải' },
  Scheme: { label: 'Phạm vi truy cập của bộ cân bằng tải' },
  StorageClass: { label: 'Lớp lưu trữ S3' },
  PublicAccessBlock: { label: 'Cấu hình chặn truy cập công khai (JSON)' },
  PolicyExposure: { label: 'Phạm vi truy cập theo chính sách bucket' },
  OriginAccessMode: { label: 'Quyền truy cập nguồn gốc CloudFront' },
  ViewerGeography: { label: 'Khu vực người xem CloudFront', hint: 'Chọn khu vực của người xem để xác định đơn giá phân phối nội dung.' },
  CachePolicyIntent: { label: 'Chính sách bộ nhớ đệm dự kiến' },
  ProtocolType: { label: 'Giao thức API' },
  MemorySize: { label: 'Bộ nhớ Lambda', unit: 'MB' },
  Architectures: { label: 'Kiến trúc bộ xử lý' },
  ConcurrentLimit: { label: 'Số lượt chạy Lambda đồng thời tối đa' },
  Engine: { label: 'Hệ quản trị cơ sở dữ liệu' },
  DBInstanceClass: { label: 'Loại máy RDS' },
  MultiAZ: { label: 'Triển khai ở nhiều vùng sẵn sàng (Multi-AZ)' },
  StorageType: { label: 'Loại lưu trữ RDS' },
  AllocatedStorage: { label: 'Dung lượng đã cấp', unit: 'GiB' },
  StorageEncrypted: { label: 'Mã hóa dữ liệu lưu trữ' },
  PubliclyAccessible: { label: 'Cho phép truy cập công khai' },
  BackupRetentionPeriod: { label: 'Thời gian giữ bản sao lưu', unit: 'ngày' },
  Port: { label: 'Cổng kết nối cơ sở dữ liệu' },
  BillingMode: { label: 'Chế độ tính phí DynamoDB' },
  TableClass: { label: 'Lớp bảng DynamoDB' },
  FifoQueue: { label: 'Hàng đợi FIFO', hint: 'FIFO giữ thứ tự xử lý tin nhắn.' },
  FifoTopic: { label: 'Chủ đề FIFO', hint: 'FIFO dùng để phân phối tin nhắn theo thứ tự.' },
  DeliveryType: { label: 'Dịch vụ nhận tin nhắn' },
} satisfies Record<string, FieldCopy>));

export const usageCopy = new Map<string, FieldCopy>(Object.entries({
  monthlyApplicationRequests: { label: 'Số yêu cầu ứng dụng', hint: 'Dùng làm lưu lượng cơ sở cho các kịch bản 1×, 2× và 5×.' },
  operatingHours: { label: 'Số giờ hoạt động', hint: 'Dùng để tính phí theo thời gian chạy của tài nguyên.' },
  provisionedHours: { label: 'Số giờ duy trì dung lượng đã cấp' },
  publicIpv4Hours: { label: 'Tổng số giờ sử dụng IPv4 công khai', hint: 'Cộng thời gian sử dụng của từng địa chỉ. Ví dụ: 2 địa chỉ dùng 10 giờ mỗi địa chỉ thì nhập 20.' },
  processedData: { label: 'Dữ liệu đi qua NAT Gateway' },
  lcuHours: { label: 'Mức sử dụng bộ cân bằng tải (LCU)' },
  storage: { label: 'Dung lượng lưu trữ tính theo tháng' },
  additionalIops: { label: 'IOPS bổ sung' },
  additionalThroughput: { label: 'Thông lượng bổ sung' },
  getRequests: { label: 'Số yêu cầu đọc đối tượng (GET)' },
  putRequests: { label: 'Số yêu cầu ghi đối tượng (PUT)' },
  dataOut: { label: 'Dữ liệu truyền ra ngoài' },
  httpRequests: { label: 'Số yêu cầu HTTP' },
  httpsRequests: { label: 'Số yêu cầu HTTPS' },
  requests: { label: 'Số yêu cầu API' },
  billableRequestUnits: { label: 'Số đơn vị yêu cầu tính phí', hint: 'Một yêu cầu ứng dụng có thể tương ứng nhiều đơn vị tính phí.' },
  averagePayload: { label: 'Dung lượng trung bình mỗi yêu cầu' },
  invocations: { label: 'Số lượt gọi Lambda' },
  averageDuration: { label: 'Thời gian chạy trung bình mỗi lượt gọi' },
  backupStorage: { label: 'Dung lượng sao lưu tính theo tháng' },
  readUnits: { label: 'Số đơn vị đọc DynamoDB' },
  writeUnits: { label: 'Số đơn vị ghi DynamoDB' },
  requestUnits: { label: 'Số đơn vị yêu cầu SQS tính phí' },
  publishUnits: { label: 'Số đơn vị gửi tin nhắn SNS' },
  deliveryUnits: { label: 'Số đơn vị phân phối tin nhắn SNS' },
  monthlyBudget: { label: 'Ngân sách hằng tháng' },
  expectedPeakRps: { label: 'Lưu lượng yêu cầu lúc cao điểm' },
  availabilityTarget: { label: 'Mục tiêu thời gian sẵn sàng' },
  rto: { label: 'Thời gian khôi phục mục tiêu (RTO)', hint: 'Thời gian gián đoạn tối đa có thể chấp nhận.' },
  rpo: { label: 'Mức mất dữ liệu có thể chấp nhận (RPO)', hint: 'Nhập khoảng thời gian dữ liệu có thể bị mất, tính ngược từ lúc xảy ra sự cố.' },
} satisfies Record<string, FieldCopy>));

const unitLabels = new Map([
  ['count/month', 'lượt/tháng'], ['request-unit/month', 'đơn vị/tháng'], ['hour/month', 'giờ/tháng'],
  ['GB-month', 'GB-tháng'], ['GB/month', 'GB/tháng'], ['LCU-hour/month', 'LCU-giờ/tháng'],
  ['IOPS', 'IOPS'], ['MB/s', 'MB/giây'], ['KB/request', 'KB/yêu cầu'], ['ms', 'mili giây'],
  ['USD/month', 'USD/tháng'], ['request/s', 'yêu cầu/giây'], ['percent', '%'],
  ['minute', 'phút'], ['GB-second/month', 'GB-giây/tháng'],
]);
export const unitLabel = (unit: string) => unitLabels.get(unit) ?? unit;

const enumLabels = new Map([
  ['public', 'Công khai'], ['private', 'Riêng tư'], ['known', 'Đã khai báo'], ['unknown', 'Chưa biết'],
  ['internet-facing', 'Hướng ra Internet'], ['internal', 'Nội bộ'], ['application', 'Application Load Balancer'],
  ['STANDARD', 'Tiêu chuẩn (Standard)'], ['PAY_PER_REQUEST', 'Theo yêu cầu'], ['postgres', 'PostgreSQL'],
  ['privateOAC', 'Riêng tư qua CloudFront OAC'], ['sqs', 'Amazon SQS'], ['lambda', 'AWS Lambda'],
]);

export function configValueLabel(value: unknown): string {
  if (Array.isArray(value)) return value.map(configValueLabel).join(', ');
  if (typeof value === 'boolean') return value ? 'Có' : 'Không';
  return enumLabels.get(String(value)) ?? String(value);
}


export const meterNames = new Map([
  ['alb.hours','Giờ chạy ALB'], ['alb.lcu','Mức sử dụng LCU'], ['ec2.compute-hours','Giờ chạy EC2'],
  ['s3.standard-storage','Dung lượng S3 Standard'], ['s3.get','Yêu cầu GET'], ['s3.put','Yêu cầu PUT'],
  ['cloudfront.viewer-data-out','Dữ liệu CloudFront gửi đến người xem'],
  ['cloudfront.http-requests','Yêu cầu HTTP'], ['cloudfront.https-requests','Yêu cầu HTTPS'],
  ['vpc.nat-hours','Giờ chạy NAT Gateway'], ['vpc.nat-data','Dữ liệu qua NAT Gateway'], ['vpc.public-ipv4','Giờ sử dụng IPv4 công khai'],
  ['ebs.gp3-storage','Dung lượng EBS gp3'], ['ebs.gp3-iops','IOPS bổ sung'], ['ebs.gp3-throughput','Thông lượng bổ sung'],
  ['apigw.http-requests','Yêu cầu HTTP API'], ['network.internet-egress','Dữ liệu truyền ra Internet'],
  ['lambda.requests','Số lượt gọi Lambda'], ['lambda.compute','Thời gian và bộ nhớ thực thi Lambda'],
  ['rds.postgres-instance','Giờ chạy RDS PostgreSQL'], ['rds.storage','Dung lượng lưu trữ RDS'], ['rds.backup','Dung lượng sao lưu RDS'],
  ['dynamodb.read','Đơn vị đọc DynamoDB'], ['dynamodb.write','Đơn vị ghi DynamoDB'], ['dynamodb.storage','Dung lượng DynamoDB'],
  ['sqs.standard-requests','Đơn vị yêu cầu SQS'], ['sns.standard-publish','Đơn vị gửi tin nhắn SNS'], ['sns.delivery','Đơn vị phân phối tin nhắn SNS'],
]);
