export type Role = 'OWNER' | 'MANAGER' | 'EMPLOYEE';
export interface AuthUser {
  id: string;
  stationId: string;
  username: string;
  email: string | null;
  fullName: string;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  employeeId: string | null;
  sessionVersion: number;
}
export interface UserSummary {
  id: string;
  fullName: string;
  username: string;
  email?: string | null;
  role: Role;
  isActive: boolean;
  mustChangePassword?: boolean;
}
export interface Employee {
  id: string;
  userId: string;
  employeeCode: string;
  phone?: string | null;
  position: string;
  startDate: string;
  notes: string;
  user: UserSummary;
}
export interface DirectoryEntry {
  id: string;
  fullName: string;
  position: string;
}
export interface Station {
  id: string;
  name: string;
  address: string;
  country: string;
  currency: string;
  timezone: string;
  lateGraceMinutes: number;
  dailyWorkMinutes: number;
  cashDiscrepancyThresholdMinor: number;
  expenseCategories: string[];
  taskTemplates?: TaskTemplate[];
}
export interface FuelType {
  id: string;
  name: string;
  color: string;
  currentPriceTenThousandths: number;
  isActive: boolean;
}
export interface Shift {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string;
  status: string;
  responsibleEmployeeId?: string | null;
  responsibleEmployee?: Employee | null;
  openingCashMinor: number;
  actualCashMinor?: number | null;
  expectedCashMinor?: number | null;
  discrepancyMinor?: number | null;
  discrepancyExplanation?: string | null;
  notes: string;
  assignments: { id: string; employeeId: string; employee: Employee }[];
}
export interface Sale {
  id: string;
  reference: string;
  fuelTypeId: string;
  fuelType: FuelType;
  employee: Employee;
  employeeId: string;
  shiftId: string | null;
  shift: Shift | null;
  volumeMl: number;
  unitPriceTenThousandths: number;
  totalMinor: number;
  paymentMethod: string;
  occurredAt: string;
  customer?: string;
  notes?: string;
  reversal?: { reason: string; createdAt: string } | null;
}
export interface Tank {
  id: string;
  isActive?: boolean;
  name: string;
  fuelTypeId: string;
  fuelType: FuelType;
  capacityMl: number;
  openingStockMl: number;
  minimumStockMl: number;
  theoreticalStockMl: number;
  latestMeasurement?: { actualStockMl: number; discrepancyMl: number; measuredAt: string } | null;
  deliveries?: {
    id: string;
    supplier: string;
    volumeMl: number;
    costMinor: number;
    deliveredAt: string;
  }[];
  adjustments?: { id: string; volumeMl: number; reason: string; createdAt: string }[];
}
export interface Attendance {
  id: string;
  employeeId: string;
  employee: Employee;
  shift?: Shift | null;
  clockIn: string;
  clockOut?: string | null;
  workMinutes: number;
  breakMinutes: number;
  overtimeMinutes: number;
  isLate: boolean;
  correctionReason?: string;
  breaks: { id: string; startsAt: string; endsAt?: string | null }[];
}
export interface AttendanceRequest {
  id: string;
  employee: Employee;
  type: string;
  startsAt: string;
  endsAt: string;
  reason: string;
  status: string;
  reviewNote?: string;
}
export interface Task {
  id: string;
  title: string;
  instructions: string;
  priority: string;
  status: string;
  dueAt?: string | null;
  shiftId?: string;
  shift?: Shift | null;
  checklistJson: string;
  checklist?: string[];
  referenceImage?: string;
  assignments: {
    id: string;
    employeeId: string;
    status: string;
    comment: string;
    checklistJson?: string;
    checklist?: string[];
    employee: Employee;
  }[];
  completions: {
    id: string;
    employeeId: string;
    notes: string;
    checklistJson: string;
    evidenceImage?: string;
    completedAt: string;
  }[];
}
export interface TaskTemplate {
  id: string;
  name: string;
  instructions: string;
  checklistJson: string;
  recurrence: string;
  isActive: boolean;
}
export interface Handover {
  id: string;
  shiftId: string;
  shift: Shift;
  outgoingEmployeeId: string;
  incomingEmployeeId: string;
  outgoingEmployee: Employee;
  incomingEmployee: Employee;
  status: string;
  cashMinor: number;
  notes: string;
  pendingTasks: string;
  unresolvedIssues: string;
  equipmentProblems: string;
  submittedAt: string;
  confirmations: { accepted: boolean; cashMinor: number; notes: string; confirmedAt: string }[];
}
export interface Expense {
  id: string;
  category: string;
  description: string;
  amountMinor: number;
  paymentMethod: string;
  paidFromTill: boolean;
  spentAt: string;
  status: string;
  employeeId: string;
  employee: Employee;
  shiftId?: string;
  shift?: Shift;
  receiptImage?: string;
  approval?: { reason: string; reviewedAt: string } | null;
}
export interface Incident {
  id: string;
  category: string;
  title: string;
  description: string;
  priority: string;
  status: string;
  occurredAt: string;
  employee: Employee;
  assignedEmployeeId?: string;
  assignedEmployee?: Employee;
  shiftId?: string;
  image?: string;
  resolution?: string;
  comments: {
    id: string;
    employeeId: string;
    employee?: Employee;
    comment: string;
    createdAt: string;
  }[];
}
export interface Announcement {
  id: string;
  title: string;
  message: string;
  important: boolean;
  createdAt: string;
  author?: UserSummary;
  targetRole?: Role;
  acknowledged: boolean;
  acknowledgements?: { userId: string }[];
}
export interface Notification {
  id: string;
  title: string;
  message: string;
  link: string;
  createdAt: string;
  readAt?: string | null;
}
export interface AuditLog {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  user?: UserSummary | null;
  createdAt: string;
  reason?: string;
  previousValues?: string | null;
  newValues?: string | null;
}
export interface DashboardData {
  station: Station;
  date: string;
  stats: {
    revenueMinor: number;
    volumeMl: number;
    transactions: number;
    activeEmployees: number;
    onShift: number;
    pendingTasks: number;
    pendingExpenses: number;
    openIncidents: number;
    discrepancyMinor: number;
    cashMinor: number;
    cardMinor: number;
    otherMinor: number;
    creditMinor: number;
    expensesMinor: number;
  };
  previous: { revenueMinor: number; volumeMl: number; transactions: number };
  revenueTrend: {
    date: string;
    label: string;
    revenueMinor: number;
    volumeMl: number;
    expensesMinor: number;
  }[];
  fuelSales: {
    id: string;
    name: string;
    color: string;
    revenueMinor: number;
    volumeMl: number;
    percentage: number;
  }[];
  payments: { name: string; valueMinor: number; count: number }[];
  inventory: Tank[];
  recentSales: Sale[];
  onDuty: Attendance[];
  recentActivity: AuditLog[];
  alerts: { title: string; message: string; priority: string; link: string }[];
  upcomingShifts: Shift[];
}
export interface ShiftSummary {
  shift: Shift;
  salesMinor: number;
  cashSalesMinor: number;
  cardSalesMinor: number;
  creditSalesMinor: number;
  otherSalesMinor: number;
  cashRefundsMinor: number;
  cashExpensesMinor: number;
  cashWithdrawalsMinor: number;
  expectedCashMinor: number;
  pendingExpenseCount: number;
  pendingExpenses: Expense[];
}
export interface ReportData {
  title: string;
  columns: { key: string; label: string }[];
  rows: Record<string, string | number>[];
  summary: {
    revenueMinor: number;
    operatingExpensesMinor: number;
    fuelPurchasesMinor: number;
    grossProfitMinor: number | null;
    netProfitMinor: number | null;
  };
  note: string;
}
