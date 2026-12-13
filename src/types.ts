export type UserRole = 'ADMIN' | 'SCANNER';

export interface AuthUser {
  id: number;
  role: UserRole;
  name: string;
  identifier: string;
  assignedEventId?: number | null;
  assignedEventName?: string | null;
  assignedGateId?: number | null;
  assignedGateName?: string | null;
}

export interface BrandingConfig {
  platformName: string;
  platformLogoUrl: string;
  currency: string;
  currencySymbol: string;
}

export interface EventRecord {
  id: number;
  name: string;
  description: string;
  venue: string;
  event_date: string;
  start_time: string;
  end_time: string;
  banner_url: string;
  organizer: string;
  contact_info: string;
  sales_open_date: string;
  sales_close_date: string;
  status: 'DRAFT' | 'PUBLISHED' | 'SUSPENDED' | 'CLOSED';
  verification_rules: string;
  public_sales_enabled?: number;
  max_tickets_per_order?: number;
  service_fee_percent?: number;
  created_at: string;
  updated_at: string;
  total_tickets?: number;
  used_tickets?: number;
  unused_tickets?: number;
  cancelled_tickets?: number;
  revenue?: number;
}

export interface TicketCategory {
  id: number;
  event_id: number;
  name: string;
  price: number;
  quota: number;
  design_style: string;
  access_permissions: string;
  distribution_mode: string;
  allow_public_sales?: number;
  max_per_order?: number;
  available_quantity?: number;
  created_at: string;
}

export interface GateRecord {
  id: number;
  event_id: number;
  name: string;
  code: string;
  location: string;
  is_active: number;
  created_at: string;
}

export interface TicketRecord {
  id: number;
  ticket_number: string;
  serial_number: string;
  qr_token: string;
  event_id: number;
  category_id: number;
  batch_id: number | null;
  order_id?: number | null;
  purchase_reference?: string;
  holder_name: string;
  holder_email: string;
  price: number;
  status: 'UNUSED' | 'USED' | 'REVOKED' | 'CANCELLED';
  distribution_status: 'GENERATED' | 'DISTRIBUTED' | 'SOLD';
  verified_at: string | null;
  verified_by_name: string;
  verified_gate_name: string;
  reissued_from_ticket_id: number | null;
  created_at: string;
  updated_at: string;
  event_name?: string;
  event_date?: string;
  start_time?: string;
  end_time?: string;
  venue?: string;
  event_banner?: string;
  organizer?: string;
  category_name?: string;
  access_permissions?: string;
  design_style?: string;
}

export interface BatchRecord {
  id: number;
  batch_code: string;
  event_id: number;
  category_id: number;
  requested_qty: number;
  generated_qty: number;
  unit_price: number;
  status: string;
  created_at: string;
  event_name?: string;
  category_name?: string;
}

export interface VerificationLog {
  id: number;
  ticket_id: number | null;
  ticket_number_attempted: string;
  event_id: number | null;
  event_name?: string;
  scanner_id: number | null;
  scanner_name: string;
  gate_id: number | null;
  gate_name: string;
  action: 'SCAN_CHECK' | 'CONFIRM_ENTRY';
  outcome: 'VALID' | 'ALREADY_USED' | 'INVALID' | 'REVOKED' | 'EVENT_MISMATCH' | 'EVENT_INACTIVE';
  reason: string;
  created_at: string;
  category_name?: string;
  holder_name?: string;
}

export interface ScannerAccount {
  id: number;
  name: string;
  username: string;
  assigned_event_id: number | null;
  assigned_gate_id: number | null;
  is_active: number;
  last_active_at: string | null;
  created_at: string;
  event_name?: string | null;
  gate_name?: string | null;
  gate_code?: string | null;
  total_confirmed?: number;
}

export interface SystemSettings {
  id: number;
  platform_name: string;
  platform_logo_url: string;
  currency: string;
  currency_symbol: string;
  timezone: string;
  ticket_prefix: string;
  ticket_number_format: string;
  default_ticket_design: string;
  allow_reentry: number;
  strict_event_window: number;
  require_confirm_entry: number;
  scanner_allow_manual_id: number;
  scanner_allow_image_upload: number;
  email_enabled: number;
  email_sender_name: string;
  email_sender_address: string;
  smtp_host: string;
  pdf_paper_size: string;
  pdf_include_terms: number;
  reservation_minutes?: number;
  service_fee_percent?: number;
  paystack_enabled?: number;
  updated_at: string;
}

export interface PublicEvent extends EventRecord {
  categories: (TicketCategory & { available_quantity: number })[];
  starting_price: number;
  total_available: number;
  effective_fee_percent: number;
}

export interface TicketOrderItem {
  id: number;
  order_id: number;
  category_id: number;
  category_name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  holders_json: string;
}

export interface TicketOrder {
  id: number;
  order_reference: string;
  payment_reference: string;
  event_id: number;
  event_name?: string;
  event_date?: string;
  start_time?: string;
  end_time?: string;
  venue?: string;
  organizer?: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  total_quantity: number;
  subtotal_amount: number;
  fee_amount: number;
  total_amount: number;
  currency: string;
  payment_gateway: string;
  payment_status: 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'REFUNDED';
  gateway_channel: string;
  gateway_response: string;
  email_status: string;
  reserved_until: string;
  paid_at: string | null;
  refunded_at: string | null;
  created_at: string;
  updated_at: string;
  items?: TicketOrderItem[];
}

export interface SalesDashboardData {
  kpis: {
    totalOnlineSales: number;
    paidOrders: number;
    pendingOrders: number;
    failedOrders: number;
    refundedOrders: number;
    ticketsSoldOnline: number;
  };
  integrations: {
    paystackConfigured: boolean;
    resendConfigured: boolean;
  };
  salesByEvent: {
    event_id: number;
    event_name: string;
    paid_orders: number;
    tickets_sold: number;
    revenue: number;
  }[];
  salesByCategory: {
    category_id: number;
    category_name: string;
    event_name: string;
    tickets_sold: number;
    revenue: number;
  }[];
  orders: TicketOrder[];
}

export type NavPage =
  | 'dashboard'
  | 'events'
  | 'generate'
  | 'tickets'
  | 'sales'
  | 'scanner'
  | 'scanners'
  | 'situation-room'
  | 'reports'
  | 'settings';

