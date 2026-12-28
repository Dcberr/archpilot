import { configCopy, unitLabel, usageCopy } from './field-copy';
import type { Graph, Issue, ServiceCatalog } from './types';

const guidance: Record<string, [title: string, correction: string]> = {
  SCHEMA_INVALID: ['Dữ liệu bản nháp sai định dạng', 'Mở chi tiết kỹ thuật để tìm vị trí cần sửa trong JSON của bản nháp.'],
  CATALOG_VERSION_UNKNOWN: ['Phiên bản danh mục chưa khả dụng', 'Kiểm tra phiên bản danh mục đã gắn với bản nháp trước khi lưu lại.'],
  DUPLICATE_ID: ['Thành phần trùng mã định danh', 'Giữ một thành phần cho mỗi mã. Kiểm tra lại các kết nối đến thành phần bị trùng.'],
  REGION_MISMATCH: ['VPC khác khu vực với dự án', 'Đặt VPC trong cùng khu vực AWS với dự án.'],
  PARENT_KIND_MISMATCH: ['Nhóm triển khai chưa phù hợp', 'Đặt vùng sẵn sàng trong VPC, và đặt subnet trong vùng sẵn sàng.'],
  DUPLICATE_AZ: ['Trùng vùng sẵn sàng trong VPC', 'Chọn mã vùng sẵn sàng khác hoặc gộp các nhóm cùng vùng.'],
  AZ_LIMIT_EXCEEDED: ['Vượt giới hạn vùng sẵn sàng', 'Giảm còn tối đa hai vùng sẵn sàng trong bản thiết kế này.'],
  SUBNET_CIDR_INVALID: ['Dải địa chỉ subnet không hợp lệ', 'Nhập CIDR đúng định dạng và nằm trong dải địa chỉ của VPC cha.'],
  SUBNET_CIDR_OVERLAP: ['Dải địa chỉ subnet bị chồng lấn', 'Chọn CIDR khác, nằm trong VPC và không giao với các subnet cùng VPC.'],
  RESOURCE_TYPE_UNKNOWN: ['Loại tài nguyên chưa được hỗ trợ', 'Chọn loại tài nguyên có trong danh mục AWS của dự án.'],
  RESOURCE_SCOPE_MISMATCH: ['Phạm vi tài nguyên chưa phù hợp', 'Đặt tài nguyên theo vùng của dự án hoặc dùng phạm vi toàn cầu nếu dịch vụ yêu cầu.'],
  PLACEMENT_MISMATCH: ['Vị trí triển khai không tương thích', 'Kiểm tra VPC, vùng sẵn sàng và subnet của các thành phần liên quan.'],
  PLACEMENT_INCOMPLETE: ['Thiếu vị trí triển khai', 'Chọn các nhóm triển khai cần thiết cho loại tài nguyên, chẳng hạn VPC hoặc subnet.'],
  REFERENCE_NOT_FOUND: ['Thành phần được tham chiếu không còn tồn tại', 'Chọn lại thành phần đang có trên canvas hoặc xóa tham chiếu cũ.'],
  RELATION_NOT_SUPPORTED: ['Kiểu kết nối không phù hợp', 'Chọn kiểu kết nối được hỗ trợ cho cặp nguồn và đích, hoặc đổi đầu kết nối.'],
  NETWORK_EVIDENCE_MISSING: ['Thiếu thông tin mạng để kiểm tra', 'Khai báo vị trí mạng, tuyến hoặc quy tắc lưu lượng liên quan để hoàn tất kiểm tra.'],
  ATTACHMENT_ZONE_MISMATCH: ['EC2 và ổ đĩa khác vùng sẵn sàng', 'Đặt EC2 và ổ EBS trong cùng vùng sẵn sàng trước khi gắn.'],
  ATTACHMENT_CARDINALITY: ['Cách gắn ổ đĩa chưa phù hợp', 'Gắn một ổ EBS vào nhóm EC2 phù hợp và kiểm tra số lượng ổ đĩa so với số máy.'],
  DUPLICATE_RELATION: ['Kết nối đã tồn tại', 'Giữ một kết nối cho cùng nguồn, đích và kiểu liên kết.'],
  BILLING_LEG_INVALID: ['Khai báo luồng tính phí chưa hợp lệ', 'Kiểm tra kiểu phí, hướng lưu lượng và tài nguyên chịu phí trên kết nối.'],
  BILLING_METER_AMBIGUOUS: ['Luồng tính phí bị khai báo trùng', 'Giữ một khai báo cho mỗi luồng tính phí, tại tài nguyên hoặc trên kết nối phù hợp.'],
  LAYOUT_REFERENCE_NOT_FOUND: ['Bố cục tham chiếu thành phần đã mất', 'Xóa tọa độ của thành phần đã bị xóa trong JSON của bản nháp.'],
  CONFIG_FIELD_UNKNOWN: ['Thuộc tính không có trong danh mục', 'Xóa thuộc tính không được hỗ trợ trong JSON hoặc chọn thuộc tính tương ứng trong bảng thuộc tính.'],
  CATALOG_OPTION_UNVERIFIED: ['Giá trị cấu hình chưa có dữ liệu xác minh', 'Chọn giá trị có trong danh mục của khu vực AWS hiện tại để dùng khi ước tính.'],
  ROUTE_DESTINATION_INVALID: ['Đích tuyến mạng không hợp lệ', 'Nhập CIDR IPv4 đúng địa chỉ mạng và độ dài tiền tố cho đích tuyến.'],
  ROUTE_DESTINATION_DUPLICATE: ['Trùng đích tuyến mạng', 'Giữ một tuyến cho mỗi dải địa chỉ đích trong subnet này.'],
  ROUTE_TARGET_MISMATCH: ['Đầu chuyển tiếp của tuyến không phù hợp', 'Chọn đúng loại đích và gateway thuộc VPC của subnet. Với tuyến nội bộ, bỏ tham chiếu gateway.'],
  USAGE_KEY_UNKNOWN: ['Chỉ số sử dụng không được hỗ trợ', 'Xóa chỉ số này trong JSON hoặc dùng chỉ số được liệt kê cho tài nguyên.'],
  USAGE_UNIT_INVALID: ['Giá trị hoặc đơn vị sử dụng không hợp lệ', 'Nhập lại giá trị theo đơn vị hiển thị cạnh trường và kiểm tra giới hạn của chỉ số.'],
  USAGE_FORMULA_INVALID: ['Công thức mức sử dụng không hợp lệ', 'Kiểm tra phép tính, số lượng đầu vào và đơn vị trong JSON của bản nháp.'],
  USAGE_REFERENCE_INVALID: ['Công thức tham chiếu chỉ số không hợp lệ', 'Chọn một chỉ số đầu vào đang tồn tại và có đơn vị phù hợp trong JSON.'],
  USAGE_DERIVATION_CYCLE: ['Các chỉ số phụ thuộc vòng tròn', 'Đổi đầu vào của ít nhất một công thức để chuỗi tính kết thúc ở giá trị độc lập.'],
  USAGE_INPUT_UNKNOWN: ['Chưa biết mức sử dụng', 'Nhập số liệu nếu đã có. Với giờ hoạt động, có thể dùng giá trị của dự án khi phù hợp.'],
  BILLING_BASIS_UNVERIFIED: ['Thiếu đơn vị yêu cầu tính phí', 'Nhập số đơn vị AWS tính phí cho tài nguyên trong phần Lưu lượng và yêu cầu.'],
};

const number = new Intl.NumberFormat('vi-VN');

export function describeIssue(issue: Issue, graph: Graph, catalog: ServiceCatalog) {
  const parts = issue.path.split('/').slice(1).map(part => part.replaceAll('~1', '/').replaceAll('~0', '~'));
  const [scope, index, area, key] = parts;
  const nodes = [...graph.nodes, ...graph.groups];
  const byPath = /^\d+$/.test(index ?? '') ? Number(index) : -1;
  const edgeAtPath = scope === 'edges' ? graph.edges[byPath] : undefined;
  const edge = graph.edges.find(link => link.id === issue.entityId)
    ?? (area === 'billingLegs' || !issue.entityId ? edgeAtPath : undefined);
  const payer = area === 'billingLegs' ? edge?.billingLegs?.[Number(key)]?.payerResourceId : undefined;
  const entity = nodes.find(node => node.id === (payer ?? issue.entityId))
    ?? (!issue.entityId ? (scope === 'nodes' ? graph.nodes[byPath] : scope === 'groups' ? graph.groups[byPath] : undefined) : undefined);
  const resource = entity && catalog.resources.find(item => item.type === (entity.resourceType ?? (entity.kind === 'az' ? 'logical:az' : '')));
  const name = (id: string, fallback: string) => nodes.find(node => node.id === id)?.label || fallback;
  const edgeLabel = edge && (edge.label || name(edge.sourceId, 'Nguồn chưa xác định') + ' → ' + name(edge.targetId, 'Đích chưa xác định'));
  const target = entity?.label || resource?.name || (entity ? 'Thành phần chưa đặt tên' : edgeLabel)
    || (scope === 'workload' ? 'Mức sử dụng của dự án' : scope === 'constraints' ? 'Yêu cầu của dự án'
      : issue.entityId ? 'Thành phần không còn trên canvas' : 'Bản nháp kiến trúc');
  const configKey = area === 'config' ? key : undefined;
  const usageKey = area === 'usageOverrides' ? key : scope === 'workload' || scope === 'constraints' ? index : undefined;
  const copy = configKey ? configCopy.get(configKey) : usageKey ? usageCopy.get(usageKey) : undefined;
  const field = copy?.label;
  const definition = resource?.fields.find(item => item.key === configKey);
  let [title, correction] = Object.hasOwn(guidance, issue.code)
    ? guidance[issue.code] : ['Cần kiểm tra dữ liệu', 'Mở thành phần liên quan hoặc xem vị trí trong chi tiết kỹ thuật để kiểm tra lại giá trị.'];

  if (issue.code === 'ATTACHMENT_CARDINALITY' && edge?.type === 'vpcAttachment') {
    title = 'Internet Gateway hoặc VPC đã có liên kết';
    correction = 'Giữ một Internet Gateway cho mỗi VPC và một VPC cho mỗi Internet Gateway.';
  }
  if (issue.code === 'REQUIRED_FIELD_MISSING') {
    title = 'Thiếu dữ liệu để ước tính';
    correction = field ? 'Điền giá trị cho “' + field + '” để tính phần chi phí liên quan.' : 'Bổ sung giá trị còn thiếu cho tài nguyên.';
  }
  if (issue.code === 'CONFIG_TYPE_OR_RANGE') {
    title = 'Giá trị cấu hình không hợp lệ';
    const value = configKey ? entity?.config?.[configKey] : undefined;
    const outOfBounds = typeof value === 'number' && ((definition?.min !== undefined && value < definition.min)
      || (definition?.max !== undefined && value > definition.max));
    if (outOfBounds && definition?.min !== undefined && definition.max !== undefined && definition.max < Number.MAX_SAFE_INTEGER) {
      correction = 'Nhập giá trị từ ' + number.format(definition.min) + ' đến ' + number.format(definition.max)
        + (copy?.unit ? ' ' + copy.unit : '') + '.';
    } else if (outOfBounds && definition?.min !== undefined) {
      correction = 'Nhập giá trị từ ' + number.format(definition.min) + ' trở lên.';
    } else if (configKey === 'Iops' || configKey === 'Throughput') {
      correction = 'Điều chỉnh IOPS hoặc thông lượng cho phù hợp với dung lượng và giới hạn hiệu năng của ổ đĩa.';
    } else {
      correction = copy?.hint ?? (field ? 'Kiểm tra định dạng hoặc chọn lại giá trị của “' + field + '”.'
        : 'Kiểm tra kiểu dữ liệu và giá trị ở vị trí được chỉ ra trong chi tiết kỹ thuật.');
    }
  }
  const usageUnit = usageKey && resource?.usage[usageKey];
  if (issue.code === 'USAGE_UNIT_INVALID' && usageUnit && parts.at(-1) === 'unit') {
    correction = 'Dùng đơn vị “' + unitLabel(usageUnit) + '” cho chỉ số này.';
  }
  return { title, correction, target, field, id: entity?.id ?? edge?.id, configKey: definition ? configKey : undefined };
}
