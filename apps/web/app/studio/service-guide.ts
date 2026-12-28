type Guide = { summary: string; when: string; pairs: string[]; docsUrl?: string };

export const serviceGuide = new Map<string, Guide>(Object.entries({
  'AWS::EC2::VPC': {
    summary: 'Mạng riêng để tổ chức và kiểm soát kết nối của tài nguyên AWS.',
    when: 'Dùng khi cần đặt máy chủ, cơ sở dữ liệu hoặc bộ cân bằng tải trong một mạng có dải IP và tuyến do bạn quản lý.',
    pairs: ['Subnet – chia mạng theo từng vùng sẵn sàng.', 'Security Group – giới hạn lưu lượng đến và đi từ tài nguyên.', 'Internet Gateway hoặc NAT Gateway – thiết lập đường ra Internet theo nhu cầu.'],
  },
  'AWS::EC2::Subnet': {
    summary: 'Một dải IP thuộc VPC và nằm trong một Availability Zone.',
    when: 'Dùng để chia các tầng ứng dụng. Chọn subnet công khai cho thành phần cần tuyến trực tiếp ra Internet và subnet riêng cho tầng ứng dụng hoặc dữ liệu nội bộ.',
    pairs: ['Amazon VPC – chứa subnet.', 'Internet Gateway hoặc NAT Gateway – đích tuyến khi cần kết nối Internet.', 'Amazon EC2, ALB hoặc Amazon RDS – được đặt trong subnet thích hợp.'],
    docsUrl: 'https://docs.aws.amazon.com/vpc/latest/userguide/configure-subnets.html',
  },
  'logical:az': {
    summary: 'Nhóm hiển thị tài nguyên thuộc một vùng sẵn sàng trong sơ đồ.',
    when: 'Dùng để thể hiện cách phân tán thành phần qua nhiều vùng sẵn sàng và tránh phụ thuộc vào một vùng duy nhất.',
    pairs: ['Subnet – mỗi subnet nằm trong một Availability Zone.', 'ALB và Amazon RDS – có thể được thiết kế trên nhiều vùng sẵn sàng.'],
  },
  'AWS::EC2::SecurityGroup': {
    summary: 'Tường lửa có trạng thái kiểm soát lưu lượng ở cấp tài nguyên.',
    when: 'Dùng để chỉ mở cổng và nguồn truy cập cần thiết, ví dụ cho phép máy chủ ứng dụng kết nối đến cổng PostgreSQL.',
    pairs: ['Amazon EC2 hoặc ALB – giới hạn lưu lượng ứng dụng.', 'Amazon RDS – cho phép truy cập từ nhóm bảo mật của ứng dụng.'],
  },
  'AWS::EC2::InternetGateway': {
    summary: 'Cung cấp đường kết nối giữa VPC và Internet qua tuyến phù hợp.',
    when: 'Dùng khi tài nguyên cần kết nối Internet trực tiếp. Với IPv4, tài nguyên cần địa chỉ công khai và quy tắc bảo mật phù hợp.',
    pairs: ['Amazon VPC – nơi gắn gateway.', 'Subnet công khai – bảng tuyến trỏ đến gateway.', 'NAT Gateway công khai – chuyển lưu lượng ra Internet từ subnet riêng.'],
  },
  'AWS::EC2::NatGateway': {
    summary: 'Cho phép tài nguyên trong subnet riêng khởi tạo kết nối ra ngoài.',
    when: 'Dùng NAT Gateway công khai khi ứng dụng trong subnet riêng cần tải bản cập nhật hoặc gọi API trên Internet mà không cần nhận kết nối từ Internet.',
    pairs: ['Subnet riêng – định tuyến lưu lượng đi ra qua NAT.', 'Subnet công khai và Internet Gateway – đường ra cho NAT công khai.'],
  },
  'AWS::EC2::Instance': {
    summary: 'Máy chủ ảo với loại máy và hệ điều hành do bạn chọn.',
    when: 'Dùng khi ứng dụng cần kiểm soát hệ điều hành, phần mềm chạy lâu hoặc cấu hình máy cụ thể.',
    pairs: ['Amazon EBS – ổ đĩa cho hệ điều hành và dữ liệu.', 'Application Load Balancer – phân phối yêu cầu đến các máy.', 'Subnet và Security Group – kiểm soát vị trí và kết nối.'],
  },
  'AWS::EC2::Volume': {
    summary: 'Ổ lưu trữ dạng khối có thể gắn vào máy EC2.',
    when: 'Dùng cho ổ khởi động hoặc ứng dụng cần hệ thống tệp và truy cập khối. Đặt ổ đĩa cùng vùng sẵn sàng với máy EC2.',
    pairs: ['Amazon EC2 – đọc và ghi vào ổ đĩa.', 'EBS Snapshot – sao lưu và khôi phục ổ đĩa.'],
  },
  'AWS::ElasticLoadBalancingV2::LoadBalancer': {
    summary: 'Phân phối và định tuyến lưu lượng HTTP/HTTPS tới các đích.',
    when: 'Dùng cho ứng dụng web cần chia tải, kiểm tra tình trạng đích hoặc định tuyến theo tên miền và đường dẫn.',
    pairs: ['Amazon EC2 – các máy nhận lưu lượng.', 'Subnet và Security Group – bố trí và giới hạn truy cập.'],
  },
  'AWS::S3::Bucket': {
    summary: 'Lưu trữ tệp dưới dạng đối tượng trong một bucket.',
    when: 'Dùng cho nội dung tĩnh, tệp tải lên và dữ liệu ứng dụng cần lưu lâu dài.',
    pairs: ['Amazon CloudFront – phân phối nội dung của bucket.', 'AWS Lambda – xử lý đối tượng khi có sự kiện S3.'],
  },
  'AWS::CloudFront::Distribution': {
    summary: 'Phân phối nội dung qua mạng biên và có thể lưu đệm phản hồi.',
    when: 'Dùng khi người xem ở nhiều khu vực hoặc cần phục vụ nội dung tĩnh gần người dùng. Chọn chính sách lưu đệm phù hợp với dữ liệu.',
    pairs: ['Amazon S3 – nguồn nội dung tĩnh, có thể giới hạn truy cập qua OAC.', 'Application Load Balancer – nguồn cho ứng dụng web động.'],
  },
  'AWS::ApiGatewayV2::Api': {
    summary: 'Cung cấp điểm truy cập HTTP và định tuyến yêu cầu đến tầng xử lý.',
    when: 'Dùng khi cần công bố HTTP API cho web, ứng dụng di động hoặc hệ thống tích hợp.',
    pairs: ['AWS Lambda – thực thi logic cho từng tuyến API.', 'Amazon DynamoDB – lưu dữ liệu ứng dụng qua tầng xử lý Lambda.'],
  },
  'AWS::Lambda::Function': {
    summary: 'Chạy hàm theo yêu cầu hoặc sự kiện mà không cần quản lý máy chủ.',
    when: 'Dùng cho tác vụ ngắn, API có lưu lượng thay đổi, hoặc xử lý sự kiện và tin nhắn.',
    pairs: ['Amazon API Gateway – gọi hàm khi có yêu cầu HTTP.', 'Amazon SQS hoặc Amazon SNS – kích hoạt xử lý tin nhắn.', 'Amazon DynamoDB – lưu trạng thái ứng dụng.'],
  },
  'AWS::RDS::DBInstance': {
    summary: 'Cơ sở dữ liệu PostgreSQL được AWS quản lý.',
    when: 'Dùng khi cần SQL, giao dịch và quan hệ giữa bảng. Cân nhắc Multi-AZ nếu cần dự phòng ở vùng sẵn sàng khác.',
    pairs: ['Amazon EC2 hoặc AWS Lambda – tầng ứng dụng truy vấn cơ sở dữ liệu.', 'Subnet riêng và Security Group – giới hạn truy cập đến cổng PostgreSQL.'],
  },
  'AWS::DynamoDB::Table': {
    summary: 'Bảng NoSQL cho dữ liệu khóa–giá trị và tài liệu.',
    when: 'Dùng khi biết trước cách truy cập theo khóa và cần độ trễ thấp khi lưu lượng tăng.',
    pairs: ['AWS Lambda – đọc và ghi dữ liệu ứng dụng.', 'Amazon API Gateway – phục vụ yêu cầu HTTP qua Lambda.'],
  },
  'AWS::SQS::Queue': {
    summary: 'Hàng đợi lưu tin nhắn để bên gửi và bên xử lý chạy độc lập.',
    when: 'Dùng để đệm tải đột biến, xử lý nền hoặc thử lại tác vụ chưa hoàn tất. Với hàng đợi Standard, thiết kế bên xử lý để chịu được tin nhắn lặp.',
    pairs: ['AWS Lambda hoặc Amazon EC2 – đọc và xử lý tin nhắn.', 'Amazon SNS – gửi một sự kiện tới nhiều hàng đợi.'],
  },
  'AWS::SNS::Topic': {
    summary: 'Phân phối tin nhắn từ một chủ đề đến nhiều bên đăng ký.',
    when: 'Dùng khi một sự kiện cần kích hoạt nhiều luồng xử lý hoặc nhiều hệ thống độc lập.',
    pairs: ['Amazon SQS – đệm tin nhắn riêng cho mỗi bên xử lý.', 'AWS Lambda – chạy tác vụ khi nhận được thông báo.'],
  },
} satisfies Record<string, Guide>));
