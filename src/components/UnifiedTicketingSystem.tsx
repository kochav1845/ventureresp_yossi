import { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import {
  Ticket as TicketIcon,
  FileText,
  ArrowLeft,
  DollarSign,
  CheckSquare,
  Square,
  Plus,
  AlertTriangle,
  Users,
  Archive
} from 'lucide-react';
import InvoiceMemoModal from './InvoiceMemoModal';
import TicketMemoModal from './TicketMemoModal';
import CreateReminderModal from './CreateReminderModal';
import TicketStatusChangeModal from './TicketStatusChangeModal';
import { Assignment, TicketGroup, TicketStatusOption } from './MyAssignments/types';
import TicketCard from './MyAssignments/TicketCard';
import IndividualInvoiceCard from './MyAssignments/IndividualInvoiceCard';
import BatchActionToolbar from './MyAssignments/BatchActionToolbar';
import TicketBatchActionToolbar from './MyAssignments/TicketBatchActionToolbar';
import BatchNoteModal from './MyAssignments/BatchNoteModal';
import PromiseDateModal from './MyAssignments/PromiseDateModal';
import { sortTicketsByPriority, sortTickets, TICKET_SORT_DEFAULT_DIR } from './MyAssignments/utils';
import TicketFilterSidebar, { TicketAdvancedFilters, emptyFilters } from './MyAssignments/TicketFilterSidebar';
import TicketSortControl, { TicketSort } from './MyAssignments/TicketSortControl';
import InvoiceFilterPanel from './InvoiceFilterPanel';
import { currentOrgId } from '../lib/manualRecords';
import DueDateReminders from './DueDateReminders';
import {
  DueDateReminderPlan,
  DEFAULT_REMINDER_PLAN,
  createDueDateReminders,
} from '../lib/dueDateReminders';
import {
  InvoiceFilters,
  InvoiceTab,
  TicketSourceFilter,
  DEFAULT_INVOICE_FILTERS,
  describeInvoiceFilters,
  fetchFilteredInvoices,
  findExistingAssignments,
  hasActiveInvoiceFilters,
} from '../lib/invoiceFilters';
import CollectorCalendar from './MyAssignments/CollectorCalendar';
import { format } from 'date-fns';
import { isDatePast, formatDate as formatDateUtil } from '../lib/dateUtils';
import PageHelp, { HelpSection } from './PageHelp';

const TICKETS_HELP: HelpSection[] = [
  {
    heading: 'What this page does',
    items: [
      { label: 'Tickets & assignments', body: 'Work your collection tickets: see what’s assigned to you, add notes/memos, record promises and reminders, and email customers.' },
    ],
  },
  {
    heading: 'Tabs',
    items: [
      { label: 'Create', body: 'Build a new ticket from a customer’s open invoices.' },
      { label: 'Tickets', body: 'Your list of tickets — the number is how many match the current filters.' },
      { label: 'Sort by', body: 'Orders whatever the filters leave: by priority, Total Outstanding (the open-invoice total on each ticket), date created, or date modified (the last time anything changed — edits, invoices added, notes, memos). The button beside it flips the order. Your choice is remembered on this computer.' },
      { label: 'Calendar', body: 'A month view of your promises (green), ticket due dates (rose/red when overdue), reminders (amber), and scheduled emails. Click an item to open its ticket.' },
    ],
  },
  {
    heading: 'On a ticket',
    items: [
      { label: 'Priority & status', body: 'Colored labels show urgency and where the ticket stands (open, promised, disputed, closed…).' },
      { label: 'Set Reminder', body: 'Create a dated follow-up for yourself — it shows on your Calendar that day (and can email you). Click it on the calendar to jump back to the ticket.' },
      { label: 'Promise date', body: 'Record a customer’s promise-to-pay date; shows as a green “Promise” on the calendar.' },
      { label: 'Memos & Notes', body: 'Attach text/voice notes, images or documents; “Activity Log” shows the ticket’s history.' },
      { label: 'Cust Bal / Last Pmt / Oldest Inv', body: 'Quick stats: current balance, last payment, and the oldest open invoice.' },
    ],
  },
];

interface UnifiedTicketingSystemProps {
  showOnlyAssigned?: boolean;
  onBack?: () => void;
  title?: string;
  showCalendar?: boolean;
}

interface Customer {
  customer_id: string;
  customer_name: string;
  balance: number;
}

interface Invoice {
  reference_number: string;
  date: string;
  due_date: string;
  amount: number;
  balance: number;
  description: string;
  type?: string;
  status?: string;
  color_status?: string | null;
  days_overdue?: number | null;
}

interface Collector {
  id: string;
  full_name: string;
  email: string;
}

export default function UnifiedTicketingSystem({
  showOnlyAssigned = false,
  onBack,
  title = 'Ticketing System',
  showCalendar = false
}: UnifiedTicketingSystemProps) {
  const { user, profile } = useAuth();
  const toast = useToast();
  const rawNavigate = useNavigate();
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const navigate = (path: string, options?: any) => {
    if (path.startsWith('/') && orgSlug && !path.startsWith(`/${orgSlug}`)) {
      rawNavigate(`/${orgSlug}${path}`, options);
    } else {
      rawNavigate(path, options);
    }
  };
  const location = useLocation();

  // View states
  const [activeTab, setActiveTab] = useState<'create' | 'tickets' | 'individual' | 'overdue' | 'closed'>('tickets');

  // Ticket data
  const [tickets, setTickets] = useState<TicketGroup[]>([]);
  const [individualAssignments, setIndividualAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(false);
  const [enriching, setEnriching] = useState(false);

  // Create ticket states
  const [customers, setCustomers] = useState<Customer[]>([]);
  // The chosen customer resolved on its own (fast), so the form doesn't wait for
  // the full picker list just to show/confirm who the ticket is for.
  const [selectedCustomerInfo, setSelectedCustomerInfo] = useState<Customer | null>(null);
  const [collectors, setCollectors] = useState<Collector[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<string>('');
  const [customerInvoices, setCustomerInvoices] = useState<Invoice[]>([]);
  const [loadingInvoices, setLoadingInvoices] = useState(false);
  const fmtMoney = (n: number) => `$${(Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const [selectedInvoicesForTicket, setSelectedInvoicesForTicket] = useState<string[]>([]);
  const [selectedCollector, setSelectedCollector] = useState<string>('');
  // Additional collectors the ticket is shared with. selectedCollector stays the
  // primary, because invoice_assignments.assigned_collector_id is NOT NULL and
  // plenty of existing logic keys off a single owner.
  const [extraCollectors, setExtraCollectors] = useState<string[]>([]);
  const [priority, setPriority] = useState<string>('medium');
  const [ticketType, setTicketType] = useState<string>('');
  const [ticketNotes, setTicketNotes] = useState<string>('');
  const [ticketDueDate, setTicketDueDate] = useState<string>('');
  const [dueReminderPlan, setDueReminderPlan] = useState<DueDateReminderPlan>({ ...DEFAULT_REMINDER_PLAN });
  const [creating, setCreating] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  // Synchronous in-flight guard for loadCustomers. A useState flag is not enough:
  // two effects (the 'create'-tab effect and the deep-link effect) can both call
  // loadCustomers() in the same render batch, before setLoadingCustomers(true) has
  // committed, so both would read loadingCustomers === false and fire. A ref flips
  // immediately, so only the first call runs the paginated RPC loop.
  const loadingCustomersRef = useRef(false);
  const [pendingInvoiceRef, setPendingInvoiceRef] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Invoice filters inside the create form — the same panel the Customer page
  // uses, so "everything 90+ days overdue" means the same thing in both places.
  const [createFilters, setCreateFilters] = useState<InvoiceFilters>({ ...DEFAULT_INVOICE_FILTERS });
  const [createTab, setCreateTab] = useState<InvoiceTab>('open-invoices');
  // Tickets are about money owed, so credit memos stay out unless a prefill
  // from the Customer page says that view had them switched on.
  const [createExcludeCM, setCreateExcludeCM] = useState(true);
  const prefillHandled = useRef(false);

  // Batch operations
  const [memoModalInvoice, setMemoModalInvoice] = useState<any>(null);
  const [changingColorForInvoice, setChangingColorForInvoice] = useState<string | null>(null);
  const [selectedInvoices, setSelectedInvoices] = useState<Set<string>>(new Set());
  const [showBatchColorMenu, setShowBatchColorMenu] = useState(false);
  const [showBatchNoteModal, setShowBatchNoteModal] = useState(false);
  const [batchNote, setBatchNote] = useState('');
  const [createReminder, setCreateReminder] = useState(false);
  const [reminderDate, setReminderDate] = useState('');
  const [processingBatch, setProcessingBatch] = useState(false);
  const [changingTicketStatus, setChangingTicketStatus] = useState<string | null>(null);
  const [changingTicketPriority, setChangingTicketPriority] = useState<string | null>(null);
  const [promiseDateModalInvoice, setPromiseDateModalInvoice] = useState<string | null>(null);
  const [selectedTickets, setSelectedTickets] = useState<Set<string>>(new Set());
  const [processingBulkTickets, setProcessingBulkTickets] = useState(false);

  // Options
  const [statusOptions, setStatusOptions] = useState<TicketStatusOption[]>([]);
  const [colorOptions, setColorOptions] = useState<Array<{ status_name: string; display_name: string; color_class: string }>>([]);
  const [ticketTypeOptions, setTicketTypeOptions] = useState<Array<{ value: string; label: string }>>([]);

  // Ticket memo modal
  const [ticketMemoModal, setTicketMemoModal] = useState<{
    id: string;
    ticket_number: string;
    customer_name: string;
    customer_id: string;
  } | null>(null);

  // Reminder modal
  const [reminderModal, setReminderModal] = useState<{
    type: 'ticket' | 'invoice';
    ticketId?: string;
    ticketNumber?: string;
    invoiceReference?: string;
    customerName?: string;
  } | null>(null);

  // Status change modal
  const [statusChangeModal, setStatusChangeModal] = useState<{
    ticketId: string;
    ticketNumber: string;
    currentStatus: string;
    newStatus: string;
    currentStatusDisplay?: string;
    newStatusDisplay?: string;
  } | null>(null);

  // Filters
  const [advancedFilters, setAdvancedFilters] = useState<TicketAdvancedFilters>(emptyFilters);
  const [showFilterSidebar, setShowFilterSidebar] = useState(true);

  // Sort, applied after filtering. Remembered per browser; storage can throw in private windows.
  const [ticketSort, setTicketSort] = useState<TicketSort>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('tickets_sort') || 'null');
      if (saved && saved.field in TICKET_SORT_DEFAULT_DIR && (saved.dir === 'asc' || saved.dir === 'desc')) {
        return saved;
      }
    } catch { /* fall through to the default */ }
    return { field: 'priority', dir: 'asc' };
  });
  useEffect(() => {
    try { localStorage.setItem('tickets_sort', JSON.stringify(ticketSort)); } catch { /* not persisted */ }
  }, [ticketSort]);

  // Separate closed tickets from active tickets
  const activeTickets = tickets.filter(t => t.ticket_status !== 'closed');
  const closedTickets = tickets.filter(t => t.ticket_status === 'closed');

  // Apply basic + advanced filters
  const applyAdvancedFilters = (ticketList: TicketGroup[]): TicketGroup[] => {
    return ticketList.filter(ticket => {
      const f = advancedFilters;

      // Search term
      if (f.searchTerm) {
        const q = f.searchTerm.toLowerCase();
        const matches = [
          ticket.ticket_number?.toLowerCase().includes(q),
          ticket.customer_id?.toLowerCase().includes(q),
          ticket.customer_name?.toLowerCase().includes(q),
          ticket.assigned_collector_name?.toLowerCase().includes(q),
          ticket.last_note?.note_text?.toLowerCase().includes(q),
          ticket.last_memo?.memo_text?.toLowerCase().includes(q),
          ticket.invoices?.some(inv => inv.invoice_reference_number?.toLowerCase().includes(q)),
        ].some(Boolean);
        if (!matches) return false;
      }

      // Status
      if (f.status && ticket.ticket_status !== f.status) return false;

      // Priority
      if (f.priority && ticket.ticket_priority !== f.priority) return false;

      // Ticket type
      if (f.ticketType && ticket.ticket_type !== f.ticketType) return false;

      // Assigned to
      if (f.assignedTo && ticket.assigned_collector_id !== f.assignedTo) return false;

      // Broken promise
      if (f.brokenPromise) {
        const now = new Date(); now.setHours(0, 0, 0, 0);
        const ticketPromiseBroken = ticket.ticket_status === 'promised' && ticket.promise_date && new Date(ticket.promise_date) < now;
        const hasInvBroken = ticket.invoices?.some(inv => inv.promise_date && new Date(inv.promise_date) < now);
        if (!ticketPromiseBroken && !hasInvBroken) return false;
      }

      // Created date range
      if (f.dateFrom && ticket.ticket_created_at) {
        if (new Date(ticket.ticket_created_at) < new Date(f.dateFrom)) return false;
      }
      if (f.dateTo && ticket.ticket_created_at) {
        const to = new Date(f.dateTo); to.setHours(23, 59, 59, 999);
        if (new Date(ticket.ticket_created_at) > to) return false;
      }

      // Due date range
      if (f.dueDateFrom && ticket.ticket_due_date) {
        if (new Date(ticket.ticket_due_date) < new Date(f.dueDateFrom)) return false;
      } else if (f.dueDateFrom && !ticket.ticket_due_date) return false;
      if (f.dueDateTo && ticket.ticket_due_date) {
        const to = new Date(f.dueDateTo); to.setHours(23, 59, 59, 999);
        if (new Date(ticket.ticket_due_date) > to) return false;
      }

      // Promise date range
      if (f.promiseDateFrom && ticket.promise_date) {
        if (new Date(ticket.promise_date) < new Date(f.promiseDateFrom)) return false;
      } else if (f.promiseDateFrom && !ticket.promise_date) return false;
      if (f.promiseDateTo && ticket.promise_date) {
        const to = new Date(f.promiseDateTo); to.setHours(23, 59, 59, 999);
        if (new Date(ticket.promise_date) > to) return false;
      }

      // Total ticket balance
      const totalBalance = ticket.invoices.reduce((sum, inv) => sum + (inv.balance || 0), 0);
      if (f.minTotalBalance && totalBalance < parseFloat(f.minTotalBalance)) return false;
      if (f.maxTotalBalance && totalBalance > parseFloat(f.maxTotalBalance)) return false;

      // Single invoice amount check
      if (f.minSingleInvoice) {
        const threshold = parseFloat(f.minSingleInvoice);
        if (!ticket.invoices.some(inv => (inv.balance || 0) >= threshold)) return false;
      }
      if (f.maxSingleInvoice) {
        const threshold = parseFloat(f.maxSingleInvoice);
        if (!ticket.invoices.some(inv => (inv.balance || 0) <= threshold)) return false;
      }

      // Invoice count
      const invoiceCount = ticket.invoices.length;
      if (f.minInvoiceCount && invoiceCount < parseInt(f.minInvoiceCount)) return false;
      if (f.maxInvoiceCount && invoiceCount > parseInt(f.maxInvoiceCount)) return false;

      // Days open (from ticket creation)
      if (f.minDaysOpen || f.maxDaysOpen) {
        const createdAt = ticket.ticket_created_at ? new Date(ticket.ticket_created_at) : null;
        if (createdAt) {
          const daysOpen = Math.floor((Date.now() - createdAt.getTime()) / (1000 * 60 * 60 * 24));
          if (f.minDaysOpen && daysOpen < parseInt(f.minDaysOpen)) return false;
          if (f.maxDaysOpen && daysOpen > parseInt(f.maxDaysOpen)) return false;
        }
      }

      // Customer open balance
      if (f.minCustomerBalance || f.maxCustomerBalance) {
        const custBal = ticket.customer_balance || totalBalance;
        if (f.minCustomerBalance && custBal < parseFloat(f.minCustomerBalance)) return false;
        if (f.maxCustomerBalance && custBal > parseFloat(f.maxCustomerBalance)) return false;
      }

      // Days overdue (oldest invoice)
      if (f.minDaysOverdue || f.maxDaysOverdue) {
        const today = new Date();
        let maxOverdue = 0;
        for (const inv of ticket.invoices) {
          if (inv.due_date) {
            const due = new Date(inv.due_date);
            const overdue = Math.floor((today.getTime() - due.getTime()) / (1000 * 60 * 60 * 24));
            if (overdue > maxOverdue) maxOverdue = overdue;
          }
        }
        if (f.minDaysOverdue && maxOverdue < parseInt(f.minDaysOverdue)) return false;
        if (f.maxDaysOverdue && maxOverdue > parseInt(f.maxDaysOverdue)) return false;
      }

      // Has notes / memos
      if (f.hasNotes === 'yes' && (!ticket.note_count || ticket.note_count === 0)) return false;
      if (f.hasNotes === 'no' && ticket.note_count && ticket.note_count > 0) return false;
      if (f.hasMemos === 'yes' && (!ticket.memo_count || ticket.memo_count === 0)) return false;
      if (f.hasMemos === 'no' && ticket.memo_count && ticket.memo_count > 0) return false;

      return true;
    });
  };

  const filteredTickets = applyAdvancedFilters(activeTickets);
  const filteredClosedTickets = applyAdvancedFilters(closedTickets);

  // Filter individual assignments using the search term from advanced filters
  const filteredIndividualAssignments = individualAssignments.filter(inv => {
    if (!advancedFilters.searchTerm) return true;
    const q = advancedFilters.searchTerm.toLowerCase();
    return (
      inv.invoice_reference_number?.toLowerCase().includes(q) ||
      inv.customer_name?.toLowerCase().includes(q) ||
      inv.customer?.toLowerCase().includes(q)
    );
  });

  // Filter overdue tickets (only from active filtered tickets)
  const overdueTickets = applyAdvancedFilters(
    activeTickets.filter(ticket =>
      ticket.ticket_due_date && isDatePast(ticket.ticket_due_date.split('T')[0])
    )
  );

  /**
   * The tickets actually on screen right now. ONE definition, because this was
   * duplicated three times and the copies had drifted: the one inside
   * toggleSelectAllTickets omitted the `overdue` branch under showOnlyAssigned,
   * so in My Assignments on the Overdue tab "Select All Tickets" selected every
   * FILTERED ticket rather than the overdue ones shown. Those ids then fed
   * handleBulkTicketStatusChange and handleBulkDeleteTickets -- i.e. a bulk
   * delete could hit tickets that were never on screen. The size comparison was
   * wrong for the same reason, so "Deselect All" could not clear either.
   * The chosen sort is applied here, after filtering, so it orders exactly the
   * tickets on screen.
   */
  const displayTickets = useMemo(() => sortTickets(
    showOnlyAssigned
      ? (activeTab === 'overdue' ? overdueTickets : filteredTickets)
      : activeTab === 'overdue' ? overdueTickets
      : activeTab === 'closed' ? filteredClosedTickets
      : filteredTickets,
    ticketSort.field,
    ticketSort.dir
  ), [filteredTickets, filteredClosedTickets, overdueTickets, activeTab, showOnlyAssigned, ticketSort]);

  // Compute total balance for display
  const displayedTicketsBalance = useMemo(
    () => displayTickets.reduce((sum, t) => sum + t.invoices.reduce((s, inv) => s + (inv.balance || 0), 0), 0),
    [displayTickets]
  );

  const initialLoadDone = useRef(false);
  useEffect(() => {
    if (user && profile) {
      const isFirst = !initialLoadDone.current;
      initialLoadDone.current = true;
      Promise.all([
        loadStatusOptions(),
        loadColorOptions(),
        loadTicketTypeOptions(),
        loadTickets(isFirst)
      ]);
    }
  }, [user, profile, showOnlyAssigned]);

  useEffect(() => {
    if (user && profile && activeTab === 'create') {
      loadCustomers();
      loadCollectors();
    }
  }, [user, profile, activeTab]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowCustomerDropdown(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Handle URL parameters for creating new ticket or navigating to specific ticket
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const customerId = params.get('customerId');
    const invoiceRef = params.get('invoiceRef');
    const targetTicketId = params.get('ticket');

    if (targetTicketId && !loading) {
      const targetTab = params.get('tab');
      setActiveTab(targetTab === 'closed' ? 'closed' : 'tickets');
      setTimeout(() => {
        const element = document.getElementById(`ticket-${targetTicketId}`);
        if (element) {
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
          element.classList.add('ring-4', 'ring-blue-400');
          setTimeout(() => {
            element.classList.remove('ring-4', 'ring-blue-400');
          }, 3000);
        }
      }, 500);
    }

    if ((customerId || invoiceRef) && user && profile) {
      setActiveTab('create');

      if (customers.length === 0) {
        loadCustomers();
      }
      if (collectors.length === 0) {
        loadCollectors();
      }

      if (customerId) {
        setSelectedCustomer(customerId);
        loadSelectedCustomerInfo(customerId);
        loadCustomerInvoices(customerId);
      }

      if (invoiceRef) {
        setPendingInvoiceRef(invoiceRef);
      }
    }
  }, [location.search, user, profile, loading]);

  // Auto-select pending invoice once invoices finish loading
  useEffect(() => {
    if (pendingInvoiceRef && customerInvoices.length > 0) {
      const match = customerInvoices.find(inv => inv.reference_number === pendingInvoiceRef);
      if (match) {
        setSelectedInvoicesForTicket([pendingInvoiceRef]);
      }
      setPendingInvoiceRef(null);
    }
  }, [pendingInvoiceRef, customerInvoices]);

  // Arriving from the Customer page's "Create Ticket (N)" button: the whole
  // filtered invoice set is handed over in router state, along with the filter
  // that produced it so the ticket can offer a catch-up later.
  useEffect(() => {
    const prefill = (location.state as any)?.ticketPrefill;
    if (!prefill || prefillHandled.current || !user || !profile) return;
    prefillHandled.current = true;

    setActiveTab('create');
    if (customers.length === 0) loadCustomers();
    if (collectors.length === 0) loadCollectors();

    setSelectedCustomer(prefill.customerId);
    setSearchTerm(prefill.customerName || '');
    loadSelectedCustomerInfo(prefill.customerId, prefill.customerName);

    const src = prefill.sourceFilter as TicketSourceFilter | undefined;
    if (src) {
      setCreateFilters(src.filters);
      setCreateTab(src.tab);
      setCreateExcludeCM(src.excludeCreditMemos);
    }

    loadCustomerInvoices(prefill.customerId, {
      filters: src?.filters,
      tab: src?.tab,
      excludeCreditMemos: src?.excludeCreditMemos,
      preselect: prefill.invoiceRefs || [],
    });

    // Drop the state so a reload doesn't silently re-prefill the form.
    window.history.replaceState({}, '');
  }, [location.state, user, profile]);

  // Set customer name in search field when customers load and one is pre-selected
  useEffect(() => {
    if (selectedCustomer && customers.length > 0 && !searchTerm) {
      const customer = customers.find(c => c.customer_id === selectedCustomer);
      if (customer) {
        setSearchTerm(customer.customer_name);
      }
    }
  }, [selectedCustomer, customers]);

  const loadStatusOptions = async () => {
    try {
      const { data, error } = await supabase
        .from('ticket_status_options')
        .select('id, status_name, display_name, color_class, sort_order')
        .eq('is_active', true)
        .order('sort_order', { ascending: true });

      if (error) throw error;
      setStatusOptions(data || []);
    } catch (error) {
      console.error('Error loading status options:', error);
    }
  };

  const loadColorOptions = async () => {
    try {
      const { data, error } = await supabase
        .from('invoice_color_status_options')
        .select('status_name, display_name, color_class')
        .eq('is_active', true)
        .order('sort_order', { ascending: true });

      if (error) throw error;
      setColorOptions(data || []);
    } catch (error) {
      console.error('Error loading color options:', error);
    }
  };

  const loadTicketTypeOptions = async () => {
    try {
      const { data, error } = await supabase
        .from('ticket_type_options')
        .select('value, label')
        .eq('is_active', true)
        .order('display_order', { ascending: true });

      if (error) throw error;
      setTicketTypeOptions(data || []);
      if (data && data.length > 0 && !ticketType) {
        setTicketType(data[0].value);
      }
    } catch (error) {
      console.error('Error loading ticket type options:', error);
    }
  };

  const applyEnrichment = (ticketGroupsArray: TicketGroup[], enrichmentResult: any, customerStatsResult: any, appResult: any) => {
    if (enrichmentResult.data) {
      const enrichMap = new Map<string, any>();
      enrichmentResult.data.forEach((e: any) => enrichMap.set(e.ticket_id, e));

      ticketGroupsArray.forEach(ticket => {
        const e = enrichMap.get(ticket.ticket_id);
        if (!e) return;

        ticket.promise_date = e.promise_date;
        ticket.promise_by_user_name = e.promise_by_user_name;
        ticket.ticket_created_at = e.ticket_created_at;
        ticket.ticket_updated_at = e.ticket_updated_at;
        ticket.ticket_closed_at = e.ticket_resolved_at;

        if (e.last_status_change_status) {
          const statusMatch = e.last_status_change_status.match(/Changed ticket status to "(.+?)"/);
          ticket.last_status_change = {
            status: statusMatch ? statusMatch[1] : ticket.ticket_status,
            changed_at: e.last_status_change_at,
            changed_by_name: e.last_status_change_by || 'Unknown'
          };
        }

        if (e.last_activity_description) {
          ticket.last_activity = {
            description: e.last_activity_description,
            created_at: e.last_activity_at,
            created_by_name: e.last_activity_by || 'Unknown'
          };
        }

        if (e.note_count > 0) {
          ticket.note_count = Number(e.note_count);
          ticket.has_attachments = e.has_note_attachments;
          ticket.has_images = e.has_note_images;
          ticket.has_documents = e.has_note_documents;
          if (e.last_note_text) {
            ticket.last_note = { note_text: e.last_note_text, created_at: e.last_note_at };
          }
        }

        if (e.memo_count > 0) {
          ticket.memo_count = Number(e.memo_count);
          ticket.has_memo_attachments = e.has_memo_attachments;
          ticket.has_memo_images = e.has_memo_images;
          ticket.has_memo_documents = e.has_memo_documents;
          if (e.last_memo_text) {
            ticket.last_memo = { memo_text: e.last_memo_text, created_at: e.last_memo_at };
          }
        }
      });
    }

    if (customerStatsResult.data) {
      const statsMap = new Map<string, any>();
      customerStatsResult.data.forEach((s: any) => statsMap.set(s.customer_id, s));

      ticketGroupsArray.forEach(ticket => {
        const stats = statsMap.get(ticket.customer_id);
        if (stats) {
          ticket.customer_balance = Number(stats.total_balance) || 0;
          ticket.open_invoice_count = Number(stats.open_invoice_count) || 0;
          ticket.oldest_invoice_date = stats.oldest_invoice_date;
          ticket.last_payment_amount = stats.last_payment_amount ? Number(stats.last_payment_amount) : undefined;
          ticket.last_payment_date = stats.last_payment_date;
        }
      });
    }

    if (appResult.data && appResult.data.length > 0) {
      const invoiceCollectionDate = new Map<string, string>();
      appResult.data.forEach((a: any) => {
        if (!invoiceCollectionDate.has(a.invoice_reference_number) && a.application_date) {
          invoiceCollectionDate.set(a.invoice_reference_number, a.application_date);
        }
      });

      ticketGroupsArray.forEach(ticket => {
        ticket.invoices.forEach(inv => {
          const colDate = invoiceCollectionDate.get(inv.invoice_reference_number);
          if (colDate) {
            inv.collection_date = colDate;
          }
        });
      });
    }
  };

  const buildTicketGroups = (assignments: any[]) => {
    const ticketGroups = new Map<string, TicketGroup>();
    const individualList: Assignment[] = [];

    assignments.forEach((assignment: any) => {
      if (assignment.ticket_id) {
        if (!ticketGroups.has(assignment.ticket_id)) {
          ticketGroups.set(assignment.ticket_id, {
            ticket_id: assignment.ticket_id,
            ticket_number: assignment.ticket_number || '',
            ticket_status: assignment.ticket_status || '',
            ticket_priority: assignment.ticket_priority || '',
            ticket_type: assignment.ticket_type || '',
            ticket_due_date: assignment.ticket_due_date,
            assigned_collector_id: assignment.assigned_collector_id || null,
            assigned_collector_name: assignment.collector_name || assignment.collector_email || null,
            customer_id: assignment.customer || assignment.ticket_customer_id,
            customer_name: assignment.customer_name,
            invoices: []
          });
        }
        ticketGroups.get(assignment.ticket_id)!.invoices.push(assignment);
      } else {
        individualList.push(assignment);
      }
    });

    return { ticketGroups, individualList };
  };

  const loadTickets = async (isInitialLoad = false) => {
    if (!user || !profile) return;

    if (isInitialLoad) setLoading(true);
    try {
      // Phase 1: Fetch base ticket data from two sources in parallel.
      //
      // PAGINATED. PostgREST caps a response at 1000 rows and
      // collector_assignment_details holds 1,842, so the old unpaged
      // .select('*') silently returned HTTP 206 with content-range 0-999/1842 --
      // only 219 of the 404 tickets. The rest were then "recovered" by the
      // backfill below with an EMPTY invoice list, so they looked like genuinely
      // empty tickets and any total or sort over them was wrong.
      //
      // Each page is ordered by a UNIQUE key. Without a stable ORDER BY,
      // .range() over an unordered result can repeat and skip rows between
      // pages; assignment_id is distinct across all 1,842 view rows.
      let myTicketIds: string[] = [];
      if (showOnlyAssigned) {
        // A ticket can be shared between collectors, so "mine" is no longer
        // just assigned_collector_id -- my_ticket_ids() returns every ticket I
        // am named on, whether through ticket_collectors or through holding one
        // of its invoice assignments.
        const { data: mine, error: mineError } = await supabase.rpc('my_ticket_ids');
        if (mineError) throw mineError;
        myTicketIds = (mine || []).map((r: any) => r.ticket_id).filter(Boolean);
      }

      const scope = (q: any, ticketIdCol: string) => {
        if (!showOnlyAssigned) return q;
        return myTicketIds.length > 0
          ? q.or(`assigned_collector_id.eq.${profile.id},${ticketIdCol}.in.(${myTicketIds.join(',')})`)
          : q.eq('assigned_collector_id', profile.id);
      };

      const PAGE = 1000;
      const fetchAllPages = async (build: () => any) => {
        const rows: any[] = [];
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await build().range(from, from + PAGE - 1);
          if (error) throw error;
          const batch = data || [];
          rows.push(...batch);
          if (batch.length < PAGE) break;
        }
        return rows;
      };

      const [assignments, emptyTicketRows] = await Promise.all([
        fetchAllPages(() => scope(
          supabase.from('collector_assignment_details').select('*').order('assignment_id', { ascending: true }),
          'ticket_id'
        )),
        fetchAllPages(() => scope(
          supabase.from('collection_tickets').select(`
            id,
            ticket_number,
            customer_id,
            customer_name,
            status,
            priority,
            ticket_type,
            due_date,
            assigned_collector_id,
            collector:user_profiles!collection_tickets_assigned_collector_id_fkey(full_name, email)
          `).order('id', { ascending: true }),
          'id'
        )),
      ]);

      const { ticketGroups, individualList } = buildTicketGroups(assignments);

      if (emptyTicketRows) {
        emptyTicketRows.forEach((t: any) => {
          if (!ticketGroups.has(t.id)) {
            ticketGroups.set(t.id, {
              ticket_id: t.id,
              ticket_number: t.ticket_number || '',
              ticket_status: t.status || '',
              ticket_priority: t.priority || '',
              ticket_type: t.ticket_type || '',
              ticket_due_date: t.due_date,
              assigned_collector_id: t.assigned_collector_id || null,
              assigned_collector_name: t.collector?.full_name || t.collector?.email || null,
              customer_id: t.customer_id,
              customer_name: t.customer_name,
              invoices: []
            });
          }
        });
      }

      const ticketGroupsArray = Array.from(ticketGroups.values());

      // Show base tickets immediately (before enrichment)
      const sortedBase = sortTicketsByPriority(ticketGroupsArray);
      setTickets(sortedBase);
      setIndividualAssignments(individualList);
      setLoading(false);

      // Phase 2: Enrich in background
      setEnriching(true);
      const ticketIds = ticketGroupsArray.map(t => t.ticket_id);
      const uniqueCustomerIds = [...new Set(ticketGroupsArray.map(t => t.customer_id))];
      const allInvoiceRefs = ticketGroupsArray.flatMap(t => t.invoices.map(inv => inv.invoice_reference_number));

      const [enrichmentResult, customerStatsResult, appResult, collectorsResult] = await Promise.all([
        ticketIds.length > 0
          ? supabase.rpc('get_ticket_enrichment_bulk', { p_ticket_ids: ticketIds })
          : { data: [], error: null },
        uniqueCustomerIds.length > 0
          ? supabase.rpc('get_ticket_customer_stats_bulk', { p_customer_ids: uniqueCustomerIds })
          : { data: [], error: null },
        allInvoiceRefs.length > 0
          ? supabase
              .from('payment_invoice_applications')
              .select('invoice_reference_number, application_date, amount_paid')
              .in('invoice_reference_number', allInvoiceRefs)
              .gt('amount_paid', 0)
              .order('application_date', { ascending: false })
          : { data: [], error: null },
        // Everyone on each ticket, so a shared ticket can show all its
        // collectors rather than just the primary.
        ticketIds.length > 0
          ? supabase
              .from('ticket_collectors')
              .select('ticket_id, collector_id, is_primary, user_profiles(full_name, email)')
              .in('ticket_id', ticketIds)
          : { data: [], error: null }
      ]);

      applyEnrichment(ticketGroupsArray, enrichmentResult, customerStatsResult, appResult);

      if (!collectorsResult.error && collectorsResult.data) {
        const byTicket = new Map<string, any[]>();
        (collectorsResult.data as any[]).forEach(row => {
          const list = byTicket.get(row.ticket_id) || [];
          list.push({
            id: row.collector_id,
            name: row.user_profiles?.full_name || row.user_profiles?.email || 'Unknown',
            is_primary: !!row.is_primary,
          });
          byTicket.set(row.ticket_id, list);
        });
        ticketGroupsArray.forEach(t => {
          const list = byTicket.get(t.ticket_id) || [];
          // Primary first, then alphabetical, so the order is stable.
          list.sort((a, b) =>
            a.is_primary === b.is_primary ? a.name.localeCompare(b.name) : a.is_primary ? -1 : 1
          );
          t.collectors = list;
        });
      }

      const sortedEnriched = sortTicketsByPriority([...ticketGroupsArray]);
      setTickets(sortedEnriched);
      setEnriching(false);
    } catch (error) {
      console.error('Error loading tickets:', error);
    } finally {
      setLoading(false);
      setEnriching(false);
    }
  };

  // Resolve just the chosen customer fast (one row) so the Create-Ticket form shows
  // it immediately, instead of waiting for the full ~2.8k customer picker to load.
  const loadSelectedCustomerInfo = async (customerId: string, fallbackName?: string) => {
    if (fallbackName) {
      setSelectedCustomerInfo({ customer_id: customerId, customer_name: fallbackName, balance: 0 });
      setSearchTerm(fallbackName);
    }
    const { data } = await supabase
      .from('cached_customer_balances')
      .select('customer_id, customer_name, gross_balance')
      .eq('customer_id', customerId)
      .maybeSingle();
    if (data) {
      setSelectedCustomerInfo({ customer_id: data.customer_id, customer_name: data.customer_name, balance: (data as any).gross_balance || 0 });
      setSearchTerm(prev => prev || data.customer_name);
    }
  };

  const loadCustomers = async () => {
    // Collapse concurrent calls into one: the full picker list is the same
    // regardless of which effect asked for it, and two overlapping paginated
    // get_customers_for_picker loops contend at the DB and hit the statement
    // timeout (the 500s this guard fixes).
    if (loadingCustomersRef.current) return;
    loadingCustomersRef.current = true;
    setLoadingCustomers(true);
    try {
      const allCustomers: any[] = [];
      const batchSize = 500;
      let offset = 0;
      let hasMore = true;

      while (hasMore) {
        const { data, error } = await supabase.rpc('get_customers_for_picker', {
          p_limit: batchSize,
          p_offset: offset
        });

        if (error) {
          console.error('Error loading customers:', error);
          throw error;
        }

        if (data && data.length > 0) {
          allCustomers.push(...data);
          offset += data.length;
          hasMore = data.length === batchSize;
        } else {
          hasMore = false;
        }
      }

      const mappedCustomers = allCustomers.map((c: any) => ({
        customer_id: c.customer_id,
        customer_name: c.customer_name,
        balance: c.gross_balance || 0
      }));

      setCustomers(mappedCustomers);
    } catch (error) {
      console.error('Error loading customers:', error);
      setCustomers([]);
    } finally {
      loadingCustomersRef.current = false;
      setLoadingCustomers(false);
    }
  };

  const loadCollectors = async () => {
    try {
      // Scope to the caller's organization. Without this the live org's
      // dropdown also listed every demo-org account (and vice versa), which is
      // both confusing and cross-tenant leakage of names and addresses.
      const orgId = await currentOrgId();
      const { data, error } = await supabase
        .from('user_profiles')
        .select('id, full_name, email')
        .eq('organization_id', orgId)
        .in('role', ['collector', 'manager', 'admin'])
        .eq('account_status', 'approved')
        .order('full_name');

      if (error) throw error;
      setCollectors(data || []);
    } catch (error) {
      console.error('Error loading collectors:', error);
    }
  };

  /**
   * Load the invoices offered in the create form. Goes through the same
   * filtered RPC as the Customer detail page so the Advanced Filters here
   * behave identically. `selectAll` auto-ticks the result, which is what you
   * want right after changing a filter ("the ticket is what the filter shows");
   * otherwise any selection that still matches is preserved.
   */
  const loadCustomerInvoices = async (
    customerId: string,
    opts: {
      filters?: InvoiceFilters;
      tab?: InvoiceTab;
      excludeCreditMemos?: boolean;
      selectAll?: boolean;
      preselect?: string[];
    } = {}
  ) => {
    const filters = opts.filters ?? createFilters;
    const tab = opts.tab ?? createTab;
    const excludeCM = opts.excludeCreditMemos ?? createExcludeCM;

    setLoadingInvoices(true);
    setCustomerInvoices([]);
    try {
      const rows = await fetchFilteredInvoices(customerId, filters, tab, excludeCM);
      setCustomerInvoices(rows as any);

      const refs = rows.map(r => r.reference_number);
      if (opts.preselect) {
        setSelectedInvoicesForTicket(opts.preselect.filter(r => refs.includes(r)));
      } else if (opts.selectAll) {
        setSelectedInvoicesForTicket(refs);
      } else {
        setSelectedInvoicesForTicket(prev => prev.filter(r => refs.includes(r)));
      }
    } catch (error) {
      console.error('Error loading customer invoices:', error);
      toast.error('Could not load this customer’s invoices');
    } finally {
      setLoadingInvoices(false);
    }
  };

  const handleCreateFiltersChange = (next: InvoiceFilters) => {
    setCreateFilters(next);
    if (selectedCustomer) {
      loadCustomerInvoices(selectedCustomer, { filters: next, selectAll: true });
    }
  };

  const handleCustomerSelect = (customerId: string) => {
    const customer = customers.find(c => c.customer_id === customerId);
    if (customer) {
      setSearchTerm(customer.customer_name);
      setSelectedCustomerInfo(customer);
    }
    setSelectedCustomer(customerId);
    setShowCustomerDropdown(false);
    setSelectedInvoicesForTicket([]);
    loadCustomerInvoices(customerId);
  };

  // Memoize filtered customers to prevent unnecessary recalculations
  const filteredCustomers = useMemo(() => {
    if (!searchTerm || searchTerm.trim() === '') {
      return customers;
    }

    const search = searchTerm.toLowerCase().trim();
    return customers.filter(c =>
      c.customer_name.toLowerCase().includes(search) ||
      c.customer_id.toLowerCase().includes(search)
    );
  }, [customers, searchTerm]);

  const handleCreateTicket = async () => {
    if (!selectedCustomer || !selectedCollector || selectedInvoicesForTicket.length === 0) {
      toast.warning('Please select a customer, collector, and at least one invoice');
      return;
    }

    if (!profile) {
      toast.warning('You must be logged in to create tickets');
      return;
    }

    setCreating(true);
    try {
      // Remember the criteria that produced this list so the ticket can offer a
      // "re-run filter" catch-up later. Hand-picked tickets store nothing.
      const activeSource: TicketSourceFilter | null = hasActiveInvoiceFilters(createFilters)
        ? {
            tab: createTab,
            excludeCreditMemos: createExcludeCM,
            capturedAt: new Date().toISOString(),
            filters: createFilters,
          }
        : null;

      // Invoice refs are globally unique in invoice_assignments, so adding one
      // that's already on another ticket MOVES it. Say so before doing it --
      // easy to hit now that a whole filtered batch can be selected at once.
      const alreadyAssigned = await findExistingAssignments(selectedInvoicesForTicket);
      if (alreadyAssigned.size > 0) {
        const names = Array.from(alreadyAssigned.entries())
          .slice(0, 8)
          .map(([ref, info]) => `  ${ref}${info.ticketNumber ? ` → ${info.ticketNumber}` : ''}`)
          .join('\n');
        const proceed = window.confirm(
          `${alreadyAssigned.size} of the selected invoice(s) already belong to another ticket.\n\n` +
          `${names}${alreadyAssigned.size > 8 ? `\n  …and ${alreadyAssigned.size - 8} more` : ''}\n\n` +
          `Continuing will MOVE them onto this ticket. Proceed?`
        );
        if (!proceed) {
          setCreating(false);
          return;
        }
      }

      const { data: existingTickets, error: checkError } = await supabase
        .from('collection_tickets')
        .select('*')
        .eq('customer_id', selectedCustomer)
        .eq('assigned_collector_id', selectedCollector)
        .in('status', ['open', 'in_progress']);

      if (checkError) throw checkError;

      if (existingTickets && existingTickets.length > 0) {
        const confirmMerge = window.confirm(
          `An open ticket already exists for this customer and collector (${existingTickets[0].ticket_number}). Would you like to add these invoices to the existing ticket instead?`
        );

        if (confirmMerge) {
          const merge = await attachInvoicesToTicket(
            existingTickets[0].id, selectedInvoicesForTicket, selectedCollector, ticketNotes || null,
          );
          if (merge.error) {
            toast.error(merge.error);
            setCreating(false);
            return;
          }

          // Only stamp the filter if the ticket doesn't already carry one --
          // never overwrite the criteria the ticket was originally built from.
          if (activeSource && !existingTickets[0].source_filter) {
            await supabase
              .from('collection_tickets')
              .update({ source_filter: activeSource })
              .eq('id', existingTickets[0].id);
          }

          await supabase.from('ticket_activity_log').insert({
            ticket_id: existingTickets[0].id,
            created_by: user!.id,
            activity_type: 'invoice_added',
            description: activeSource
              ? `Added ${selectedInvoicesForTicket.length} invoice(s) matching "${describeInvoiceFilters(createFilters, createTab)}"`
              : `Added ${selectedInvoicesForTicket.length} invoice(s) to ticket`
          });

          toast.success(`Successfully added ${selectedInvoicesForTicket.length} invoice(s) to ticket ${existingTickets[0].ticket_number}`);
          resetCreateForm();
          await loadTickets();
          setActiveTab('tickets');
          return;
        }
      }

      const selectedCustomerData = (selectedCustomerInfo && selectedCustomerInfo.customer_id === selectedCustomer) ? selectedCustomerInfo : customers.find(c => c.customer_id === selectedCustomer);
      if (!selectedCustomerData) {
        throw new Error('Selected customer not found');
      }

      const { data: newTicket, error: ticketError } = await supabase
        .from('collection_tickets')
        .insert({
          customer_id: selectedCustomer,
          customer_name: selectedCustomerData.customer_name,
          assigned_collector_id: selectedCollector,
          created_by: profile.id,
          priority: priority,
          status: 'open',
          ticket_type: ticketType,
          due_date: ticketDueDate || null,
          source_filter: activeSource
        })
        .select()
        .single();

      if (ticketError) throw ticketError;

      // Share the ticket with the other collectors. The primary is written by
      // the sync_primary_ticket_collector trigger, so only the extras go here.
      if (extraCollectors.length > 0) {
        const { error: shareError } = await supabase.from('ticket_collectors').insert(
          extraCollectors.map(cid => ({
            ticket_id: newTicket.id,
            collector_id: cid,
            is_primary: false,
            added_by: profile.id,
          }))
        );
        if (shareError) {
          console.error('Error sharing ticket with collectors:', shareError);
          toast.warning('Ticket created, but it could not be shared with the other collectors.');
        }
      }

      // Report a short attach rather than claiming all of them landed. The
      // ticket itself already exists at this point, so this is a warning, not
      // a failure of the whole operation.
      const attach = await attachInvoicesToTicket(
        newTicket.id, selectedInvoicesForTicket, selectedCollector, ticketNotes || null,
      );
      if (attach.error) toast.warning(attach.error);

      await supabase.from('ticket_activity_log').insert({
        ticket_id: newTicket.id,
        created_by: user!.id,
        activity_type: 'created',
        // attach.attached, not selectedInvoicesForTicket.length: the log used to
        // claim every selected invoice had been attached even when RLS had
        // refused them all.
        description:
          (activeSource
            ? `Created ticket with ${attach.attached} invoice(s) matching "${describeInvoiceFilters(createFilters, createTab)}"`
            : `Created ticket with ${attach.attached} invoice(s)`) +
          (extraCollectors.length > 0 ? `, shared with ${extraCollectors.length + 1} collectors` : '')
      });

      if (ticketNotes) {
        await supabase.from('ticket_notes').insert({
          ticket_id: newTicket.id,
          created_by_user_id: user!.id,
          note_text: ticketNotes
        });
      }

      // "Remind me before the due date" — one reminder per lead time, straight
      // into the Reminders section. Never let this sink the created ticket.
      let reminderNote = '';
      if (dueReminderPlan.enabled && ticketDueDate && profile?.id) {
        try {
          const { created: n, skippedPast } = await createDueDateReminders({
            plan: dueReminderPlan,
            dueDate: ticketDueDate,
            userId: profile.id,
            title: `Ticket ${newTicket.ticket_number} due — ${selectedCustomerData.customer_name}`,
            ticketId: newTicket.id,
            reminderType: 'follow_up',
            priority,
          });
          reminderNote = n ? ` · ${n} reminder${n === 1 ? '' : 's'} set` : '';
          if (skippedPast.length && !n) {
            toast.warning('Ticket created, but every reminder lead time had already passed.');
          }
        } catch (re: any) {
          console.error('Error scheduling due-date reminders:', re);
          toast.warning('Ticket created, but the reminders could not be scheduled: ' + (re?.message || ''));
        }
      }

      toast.success(`Ticket ${newTicket.ticket_number} created successfully!${reminderNote}`);
      resetCreateForm();
      await loadTickets();
      setActiveTab('tickets');
    } catch (error: any) {
      console.error('Error creating ticket:', error);
      toast.error('Failed to create ticket: ' + error.message);
    } finally {
      setCreating(false);
    }
  };

  const resetCreateForm = () => {
    setSelectedCustomer('');
    setCustomerInvoices([]);
    setSelectedInvoicesForTicket([]);
    setSelectedCollector('');
    setPriority('medium');
    setTicketType(ticketTypeOptions[0]?.value || '');
    setTicketNotes('');
    setTicketDueDate('');
    setSearchTerm('');
    setSelectedCustomerInfo(null);
    setCreateFilters({ ...DEFAULT_INVOICE_FILTERS });
    setCreateTab('open-invoices');
    setCreateExcludeCM(true);
    setDueReminderPlan({ ...DEFAULT_REMINDER_PLAN });
    setExtraCollectors([]);
  };

  const handleColorChange = async (invoiceRefNumber: string, newColor: string | null) => {
    if (!profile?.id) return;

    try {
      const { data: invoice } = await supabase
        .from('acumatica_invoices')
        .select('id')
        .neq('status', 'On Hold')
        .eq('reference_number', invoiceRefNumber)
        .single();

      if (!invoice) throw new Error('Invoice not found');

      if (newColor === 'green') {
        setPromiseDateModalInvoice(invoiceRefNumber);
        return;
      }

      await supabase
        .from('acumatica_invoices')
        .update({ color_status: newColor })
        .neq('status', 'On Hold')
        .eq('reference_number', invoiceRefNumber);

      await supabase.from('invoice_activity_log').insert({
        invoice_id: invoice.id,
        user_id: profile.id,
        activity_type: 'color_status_change',
        old_value: null,
        new_value: newColor,
        description: `Changed color status to ${newColor || 'none'}`
      });

      setChangingColorForInvoice(null);
      await loadTickets();
    } catch (error: any) {
      console.error('Error changing color:', error);
      toast.error('Failed to change color: ' + error.message);
    }
  };

  const handlePromiseDateConfirm = async (promiseDate: string) => {
    if (!profile?.id || !promiseDateModalInvoice) return;

    try {
      const { data: invoice } = await supabase
        .from('acumatica_invoices')
        .select('id, reference_number, customer_name')
        .neq('status', 'On Hold')
        .eq('reference_number', promiseDateModalInvoice)
        .maybeSingle();

      if (!invoice) throw new Error('Invoice not found');

      await supabase
        .from('acumatica_invoices')
        .update({
          color_status: 'green',
          promise_date: promiseDate,
          promise_by_user_id: profile.id
        })
        .neq('status', 'On Hold')
        .eq('reference_number', promiseDateModalInvoice);

      await supabase.from('invoice_activity_log').insert({
        invoice_id: invoice.id,
        user_id: profile.id,
        activity_type: 'color_status_change',
        old_value: null,
        new_value: 'green',
        description: `Marked as "Will Pay" with promise date: ${promiseDate}`
      });

      setPromiseDateModalInvoice(null);

      const wantsReminder = window.confirm('Do you want to create a reminder for this promise date?');
      if (wantsReminder) {
        navigate('/reminders', {
          state: {
            createReminder: true,
            invoiceId: invoice.id,
            invoiceReference: invoice.reference_number,
            customerName: invoice.customer_name,
            promiseDate: promiseDate
          }
        });
      } else {
        await loadTickets();
      }
    } catch (error: any) {
      console.error('Error setting promise date:', error);
      toast.error('Failed to set promise date: ' + error.message);
      setPromiseDateModalInvoice(null);
    }
  };

  const toggleInvoiceSelection = (invoiceRefNumber: string) => {
    const newSelection = new Set(selectedInvoices);
    if (newSelection.has(invoiceRefNumber)) {
      newSelection.delete(invoiceRefNumber);
    } else {
      newSelection.add(invoiceRefNumber);
    }
    setSelectedInvoices(newSelection);
  };

  const toggleSelectAll = () => {
    const allInvoices: string[] = [];

    if (activeTab === 'tickets') {
      tickets.forEach(ticket => {
        ticket.invoices.forEach(inv => allInvoices.push(inv.invoice_reference_number));
      });
    } else if (activeTab === 'individual') {
      individualAssignments.forEach(inv => allInvoices.push(inv.invoice_reference_number));
    }

    if (selectedInvoices.size === allInvoices.length) {
      setSelectedInvoices(new Set());
    } else {
      setSelectedInvoices(new Set(allInvoices));
    }
  };

  const handleSelectAllInTicket = (invoiceRefs: string[]) => {
    const allSelected = invoiceRefs.every(ref => selectedInvoices.has(ref));
    const newSelection = new Set(selectedInvoices);
    if (allSelected) {
      invoiceRefs.forEach(ref => newSelection.delete(ref));
    } else {
      invoiceRefs.forEach(ref => newSelection.add(ref));
    }
    setSelectedInvoices(newSelection);
  };

  const handleBatchColorChange = async (newColor: string | null) => {
    if (!profile?.id || selectedInvoices.size === 0) return;

    setProcessingBatch(true);
    try {
      await supabase.rpc('batch_update_invoice_color_status_by_refs', {
        p_reference_numbers: Array.from(selectedInvoices),
        p_color_status: newColor,
        p_user_id: profile.id
      });

      setShowBatchColorMenu(false);
      setSelectedInvoices(new Set());
      await loadTickets();
      toast.success(`Successfully updated ${selectedInvoices.size} invoice(s)`);
    } catch (error: any) {
      console.error('Error changing colors:', error);
      toast.error('Failed to change colors: ' + error.message);
    } finally {
      setProcessingBatch(false);
    }
  };

  const handleTicketStatusChange = async (ticketId: string, newStatus: string) => {
    if (!profile?.id) return;

    // Find the ticket to get its current status and ticket number
    const ticket = tickets.find(t => t.ticket_id === ticketId);
    if (!ticket) {
      toast.error('Ticket not found');
      return;
    }

    // Get display names for statuses
    const currentStatusOption = statusOptions.find(opt => opt.status_name === ticket.ticket_status);
    const newStatusOption = statusOptions.find(opt => opt.status_name === newStatus);

    // Show the modal to get the note
    setStatusChangeModal({
      ticketId,
      ticketNumber: ticket.ticket_number,
      currentStatus: ticket.ticket_status,
      newStatus,
      currentStatusDisplay: currentStatusOption?.display_name,
      newStatusDisplay: newStatusOption?.display_name
    });
  };

  const confirmTicketStatusChange = async (note: string) => {
    if (!statusChangeModal || !profile?.id) return;

    const { ticketId, currentStatus, newStatus } = statusChangeModal;

    setChangingTicketStatus(ticketId);
    try {
      // Get the ticket details for logging
      const { data: ticketData, error: ticketError } = await supabase
        .from('collection_tickets')
        .select('ticket_number, customer_id')
        .eq('id', ticketId)
        .single();

      if (ticketError) throw ticketError;

      // Update the ticket status
      const { error: updateError } = await supabase
        .from('collection_tickets')
        .update({ status: newStatus })
        .eq('id', ticketId);

      if (updateError) throw updateError;

      // Insert status history with note
      const { error: historyError } = await supabase
        .from('ticket_status_history')
        .insert({
          ticket_id: ticketId,
          old_status: currentStatus,
          new_status: newStatus,
          changed_by: profile.id,
          notes: note
        });

      if (historyError) throw historyError;

      // Insert activity log
      const { error: activityError } = await supabase
        .from('ticket_activity_log')
        .insert({
          ticket_id: ticketId,
          activity_type: 'status_change',
          description: `Status changed from ${currentStatus} to ${newStatus}: ${note}`,
          created_by: profile.id,
          metadata: {
            old_status: currentStatus,
            new_status: newStatus,
            note: note
          }
        });

      if (activityError) throw activityError;

      setStatusChangeModal(null);
      await loadTickets();
      toast.success('Ticket status updated successfully');
    } catch (error: any) {
      console.error('Error changing ticket status:', error);
      toast.error('Failed to change ticket status: ' + error.message);
    } finally {
      setChangingTicketStatus(null);
    }
  };

  const handleTicketPriorityChange = async (ticketId: string, newPriority: string) => {
    if (!profile?.id) return;

    setChangingTicketPriority(ticketId);
    try {
      await supabase.rpc('update_ticket_priority', {
        p_ticket_id: ticketId,
        p_new_priority: newPriority,
        p_user_id: profile.id
      });

      await loadTickets();
      toast.success('Ticket priority updated successfully');
    } catch (error: any) {
      console.error('Error changing ticket priority:', error);
      toast.error('Failed to change ticket priority: ' + error.message);
    } finally {
      setChangingTicketPriority(null);
    }
  };

  const toggleTicketSelection = (ticketId: string) => {
    const next = new Set(selectedTickets);
    if (next.has(ticketId)) {
      next.delete(ticketId);
    } else {
      next.add(ticketId);
    }
    setSelectedTickets(next);
  };

  const toggleSelectAllTickets = () => {
    if (selectedTickets.size === displayTickets.length) {
      setSelectedTickets(new Set());
    } else {
      setSelectedTickets(new Set(displayTickets.map(t => t.ticket_id)));
    }
  };

  const handleBulkTicketStatusChange = async (newStatus: string) => {
    if (!profile?.id || selectedTickets.size === 0) return;

    setProcessingBulkTickets(true);
    try {
      const allTickets = [...tickets, ...closedTickets];
      for (const ticketId of Array.from(selectedTickets)) {
        const ticket = allTickets.find(t => t.ticket_id === ticketId);
        if (!ticket || ticket.ticket_status === newStatus) continue;

        const { error: updateError } = await supabase
          .from('collection_tickets')
          .update({ status: newStatus })
          .eq('id', ticketId);

        if (updateError) throw updateError;

        await supabase
          .from('ticket_status_history')
          .insert({
            ticket_id: ticketId,
            old_status: ticket.ticket_status,
            new_status: newStatus,
            changed_by: profile.id,
            notes: `Bulk status change to ${newStatus}`
          });

        await supabase
          .from('ticket_activity_log')
          .insert({
            ticket_id: ticketId,
            activity_type: 'status_change',
            description: `Bulk status change from ${ticket.ticket_status} to ${newStatus}`,
            created_by: profile.id,
            metadata: { old_status: ticket.ticket_status, new_status: newStatus, bulk: true }
          });
      }

      setSelectedTickets(new Set());
      await loadTickets();
      toast.success(`${selectedTickets.size} ticket(s) updated to ${newStatus}`);
    } catch (error: any) {
      console.error('Bulk ticket status change error:', error);
      toast.error('Failed to update some tickets: ' + error.message);
    } finally {
      setProcessingBulkTickets(false);
    }
  };

  const handleBulkTicketPriorityChange = async (newPriority: string) => {
    if (!profile?.id || selectedTickets.size === 0) return;

    setProcessingBulkTickets(true);
    try {
      for (const ticketId of Array.from(selectedTickets)) {
        await supabase.rpc('update_ticket_priority', {
          p_ticket_id: ticketId,
          p_new_priority: newPriority,
          p_user_id: profile.id
        });
      }

      setSelectedTickets(new Set());
      await loadTickets();
      toast.success(`${selectedTickets.size} ticket(s) priority updated to ${newPriority}`);
    } catch (error: any) {
      console.error('Bulk ticket priority change error:', error);
      toast.error('Failed to update some tickets: ' + error.message);
    } finally {
      setProcessingBulkTickets(false);
    }
  };

  /**
   * Delete tickets through the delete_tickets RPC rather than a plain table
   * delete. invoice_assignments / invoice_reminders are ON DELETE SET NULL, so
   * a direct delete leaves the invoices behind as stray "individual
   * assignments" and the reminders pointing at nothing; the RPC clears them in
   * one transaction and is org-scoped server-side.
   */
  const [deletingTicketId, setDeletingTicketId] = useState<string | null>(null);

  const runTicketDelete = async (ids: string[]): Promise<boolean> => {
    const { data, error } = await supabase.rpc('delete_tickets', { p_ticket_ids: ids });
    if (error) throw error;
    const r = Array.isArray(data) ? data[0] : data;
    const parts = [`${r?.tickets_deleted ?? 0} ticket(s) deleted`];
    if (r?.assignments_deleted) parts.push(`${r.assignments_deleted} invoice assignment(s) removed`);
    if (r?.reminders_deleted) parts.push(`${r.reminders_deleted} reminder(s) removed`);
    if (r?.skipped_other_org) parts.push(`${r.skipped_other_org} skipped (different organization)`);
    toast.success(parts.join(' · '));
    return true;
  };

  const handleDeleteTicket = async (ticket: TicketGroup) => {
    const invCount = ticket.invoices?.length || 0;
    const ok = window.confirm(
      `Permanently delete ticket ${ticket.ticket_number} (${ticket.customer_name})?

` +
      `This also removes its ${invCount} invoice assignment(s), notes, memos, activity log and ` +
      `any reminders attached to it. The invoices themselves are NOT touched.

` +
      `This cannot be undone.`
    );
    if (!ok) return;

    setDeletingTicketId(ticket.ticket_id);
    try {
      await runTicketDelete([ticket.ticket_id]);
      setSelectedTickets(prev => {
        const n = new Set(prev); n.delete(ticket.ticket_id); return n;
      });
      await loadTickets();
    } catch (error: any) {
      console.error('Delete ticket error:', error);
      toast.error('Failed to delete the ticket: ' + error.message);
    } finally {
      setDeletingTicketId(null);
    }
  };

  const handleBulkDeleteTickets = async () => {
    const ids = Array.from(selectedTickets);
    if (ids.length === 0) return;

    const ok = window.confirm(
      `Permanently delete ${ids.length} ticket(s)?

` +
      `This also removes their invoice assignments, notes, memos, activity log and attached ` +
      `reminders. The invoices themselves are NOT touched.

` +
      `This cannot be undone.`
    );
    if (!ok) return;

    // Second prompt once it's a sweep rather than a handful.
    if (ids.length >= 10) {
      const typed = window.prompt(
        `That is ${ids.length} tickets. Type DELETE to confirm.`
      );
      if (typed !== 'DELETE') {
        toast.info('Nothing was deleted.');
        return;
      }
    }

    setProcessingBulkTickets(true);
    try {
      await runTicketDelete(ids);
      setSelectedTickets(new Set());
      await loadTickets();
    } catch (error: any) {
      console.error('Bulk ticket delete error:', error);
      toast.error('Failed to delete the tickets: ' + error.message);
    } finally {
      setProcessingBulkTickets(false);
    }
  };

  const handleBatchAddNote = async () => {
    if (!profile?.id || selectedInvoices.size === 0 || !batchNote.trim()) return;

    setProcessingBatch(true);
    try {
      const notePromises = Array.from(selectedInvoices).map(async (refNumber) => {
        const { data: invoice } = await supabase
          .from('acumatica_invoices')
          .select('id')
          .neq('status', 'On Hold')
          .eq('reference_number', refNumber)
          .single();

        if (!invoice) return;

        await supabase
          .from('invoice_memos')
          .insert({
            invoice_id: invoice.id,
            invoice_reference: refNumber,
            created_by_user_id: user!.id,
            memo_text: batchNote
          });

        if (createReminder && reminderDate) {
          await supabase
            .from('invoice_reminders')
            .insert({
              invoice_id: invoice.id,
              invoice_reference_number: refNumber,
              user_id: user!.id,
              reminder_date: reminderDate,
              title: `Follow up on invoice ${refNumber}`,
              description: batchNote,
              status: 'pending'
            });
        }
      });

      await Promise.all(notePromises);

      setShowBatchNoteModal(false);
      setBatchNote('');
      setCreateReminder(false);
      setReminderDate('');
      setSelectedInvoices(new Set());

      await loadTickets();

      toast.success(`Successfully added note to ${selectedInvoices.size} invoice(s)${createReminder ? ' with reminders' : ''}`);
    } catch (error: any) {
      console.error('Error adding notes:', error);
      toast.error('Failed to add notes: ' + error.message);
    } finally {
      setProcessingBatch(false);
    }
  };

  const handleOpenMemo = async (invoice: Assignment) => {
    try {
      const { data: invoiceData, error } = await supabase
        .from('acumatica_invoices')
        .select('id, reference_number, customer, customer_name, date, balance, status')
        .neq('status', 'On Hold')
        .eq('reference_number', invoice.invoice_reference_number)
        .maybeSingle();

      if (error || !invoiceData) {
        toast.error('Failed to load invoice details');
        return;
      }

      setMemoModalInvoice(invoiceData);
    } catch (err) {
      console.error('Error in handleOpenMemo:', err);
      toast.error('Failed to open memo');
    }
  };

  const handleOpenTicketMemo = (ticket: TicketGroup) => {
    setTicketMemoModal({
      id: ticket.ticket_id,
      ticket_number: ticket.ticket_number,
      customer_name: ticket.customer_name,
      customer_id: ticket.customer_id
    });
  };

  const handleOpenTicketReminder = (ticket: TicketGroup) => {
    setReminderModal({
      type: 'ticket',
      ticketId: ticket.ticket_id,
      ticketNumber: ticket.ticket_number,
      customerName: ticket.customer_name
    });
  };

  const handleOpenInvoiceReminder = (invoice: Assignment) => {
    setReminderModal({
      type: 'invoice',
      invoiceReference: invoice.invoice_reference_number,
      customerName: invoice.customer_name,
      ticketId: invoice.ticket_id || undefined,
      ticketNumber: invoice.ticket_number || undefined
    });
  };

  /**
   * Attach invoices to a ticket in ONE upsert, and report failure.
   *
   * Each of the three call sites used to loop a per-row upsert and discard the
   * result. invoice_assignments' UPDATE policy does not know about ticket
   * sharing, so moving an invoice off another collector's ticket is
   * RLS-blocked -- and because the error was dropped, the user still got
   * "Ticket created successfully!" and an activity-log line claiming N invoices
   * were attached, while the ticket showed none of them. A single upsert also
   * means a partial failure cannot masquerade as success.
   */
  const attachInvoicesToTicket = async (
    ticketId: string,
    invoiceRefs: string[],
    collectorId: string,
    notes: string | null,
  ): Promise<{ attached: number; error: string | null }> => {
    if (invoiceRefs.length === 0) return { attached: 0, error: null };

    const { data, error } = await supabase
      .from('invoice_assignments')
      .upsert(
        invoiceRefs.map(refNumber => ({
          invoice_reference_number: refNumber,
          assigned_collector_id: collectorId,
          ticket_id: ticketId,
          assigned_by: user!.id,
          notes,
        })),
        { onConflict: 'invoice_reference_number' },
      )
      .select('invoice_reference_number');

    if (error) return { attached: 0, error: error.message };

    // A silent short write means RLS refused some rows.
    const attached = data?.length ?? 0;
    if (attached < invoiceRefs.length) {
      return {
        attached,
        error: `Only ${attached} of ${invoiceRefs.length} invoice(s) could be attached. `
          + `The rest belong to another collector's ticket and you do not have permission to move them.`,
      };
    }
    return { attached, error: null };
  };

  const handleAddInvoicesToTicket = async (ticketId: string, invoiceRefs: string[], collectorId: string) => {
    if (!user?.id) return;
    try {
      const result = await attachInvoicesToTicket(ticketId, invoiceRefs, collectorId, null);
      if (result.error) {
        toast.error(result.error);
        if (result.attached === 0) return;
      }

      // Log what actually landed, not what was asked for.
      await supabase.from('ticket_activity_log').insert({
        ticket_id: ticketId,
        created_by: user.id,
        activity_type: 'invoice_added',
        description: `Added ${result.attached} invoice(s) to ticket`,
        metadata: { invoice_refs: invoiceRefs, attached: result.attached }
      });

      await loadTickets();
    } catch (error: any) {
      console.error('Error adding invoices to ticket:', error);
      throw error;
    }
  };

  const handleRemoveInvoiceFromTicket = async (ticketId: string, invoiceRef: string) => {
    if (!user?.id) return;
    try {
      const { error } = await supabase
        .from('invoice_assignments')
        .delete()
        .eq('ticket_id', ticketId)
        .eq('invoice_reference_number', invoiceRef);

      if (error) throw error;

      await supabase.from('ticket_activity_log').insert({
        ticket_id: ticketId,
        created_by: user.id,
        activity_type: 'invoice_removed',
        description: `Removed invoice ${invoiceRef} from ticket`,
        metadata: { invoice_ref: invoiceRef }
      });

      await loadTickets();
    } catch (error: any) {
      console.error('Error removing invoice from ticket:', error);
      throw error;
    }
  };

  const totalInvoiceCount =
    activeTab === 'tickets'
      ? tickets.reduce((sum, ticket) => sum + ticket.invoices.length, 0)
      : individualAssignments.length;


  const selectedCustomerData = (selectedCustomerInfo && selectedCustomerInfo.customer_id === selectedCustomer) ? selectedCustomerInfo : customers.find(c => c.customer_id === selectedCustomer);

  const showSidebar = showFilterSidebar && activeTab !== 'create';

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      {/* Top header bar */}
      <div className="bg-white border-b border-gray-200 px-6 py-4 flex-shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="flex items-center gap-4">
            {onBack && (
              <button
                onClick={onBack}
                className="flex items-center gap-2 px-3 py-1.5 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors"
              >
                <ArrowLeft className="w-5 h-5" />
                Back
              </button>
            )}
            <h1 className="text-2xl font-bold text-gray-900 whitespace-nowrap">{title}</h1>
            <PageHelp title={title} sections={TICKETS_HELP} />
          </div>
          {!showOnlyAssigned && (
            <div className="flex flex-wrap items-center gap-1 bg-gray-100 rounded-lg p-1" data-tour="ticket-tabs">
              <button
                onClick={() => { setActiveTab('create'); setSelectedTickets(new Set()); }}
                data-tour="ticket-create"
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'create'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-gray-600 hover:bg-white hover:shadow-sm'
                }`}
              >
                <Plus className="w-4 h-4" />
                Create
              </button>
              <button
                onClick={() => { setActiveTab('tickets'); setSelectedTickets(new Set()); }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'tickets'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-gray-600 hover:bg-white hover:shadow-sm'
                }`}
              >
                <TicketIcon className="w-4 h-4" />
                Tickets ({filteredTickets.length})
              </button>
              <button
                onClick={() => { setActiveTab('individual'); setSelectedTickets(new Set()); }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'individual'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-gray-600 hover:bg-white hover:shadow-sm'
                }`}
              >
                <FileText className="w-4 h-4" />
                Invoices ({filteredIndividualAssignments.length})
              </button>
              <button
                onClick={() => { setActiveTab('overdue'); setSelectedTickets(new Set()); }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'overdue'
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'text-gray-600 hover:bg-white hover:shadow-sm'
                }`}
              >
                <AlertTriangle className="w-4 h-4" />
                Overdue ({overdueTickets.length})
              </button>
              <button
                onClick={() => { setActiveTab('closed'); setSelectedTickets(new Set()); }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'closed'
                    ? 'bg-gray-700 text-white shadow-sm'
                    : 'text-gray-600 hover:bg-white hover:shadow-sm'
                }`}
              >
                <Archive className="w-4 h-4" />
                Closed ({closedTickets.length})
              </button>
            </div>
          )}
          {showOnlyAssigned && (overdueTickets.length > 0 || activeTab === 'overdue') && (
            <button
              onClick={() => { setActiveTab(activeTab === 'overdue' ? 'tickets' : 'overdue'); setSelectedTickets(new Set()); }}
              title={activeTab === 'overdue' ? 'Show all my tickets' : 'Show only overdue tickets'}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold shadow-sm transition-colors ${
                activeTab === 'overdue'
                  ? 'bg-red-600 text-white hover:bg-red-700'
                  : 'bg-white text-red-600 border border-red-300 hover:bg-red-50'
              }`}
            >
              <span className="relative inline-flex">
                <AlertTriangle className="w-4 h-4" />
                {activeTab !== 'overdue' && (
                  <>
                    <span className="absolute -top-1.5 -right-1.5 w-2.5 h-2.5 bg-red-500 rounded-full animate-ping" />
                    <span className="absolute -top-1.5 -right-1.5 w-2.5 h-2.5 bg-red-500 rounded-full" />
                  </>
                )}
              </span>
              {activeTab === 'overdue'
                ? `Showing overdue (${overdueTickets.length}) — view all`
                : `Overdue Tickets (${overdueTickets.length})`}
            </button>
          )}
        </div>
      </div>

      {showCalendar && (
        <div className="px-6 pt-4 flex-shrink-0">
          <CollectorCalendar />
        </div>
      )}

      {/* Main content area - sidebar + ticket list */}
      <div className="flex flex-1 overflow-hidden">
        {/* Left Sidebar - Filter Panel */}
        {showSidebar && (
          <div className="w-64 xl:w-[300px] flex-shrink-0 border-r border-gray-200 overflow-y-auto bg-white">
            <TicketFilterSidebar
              filters={advancedFilters}
              onFiltersChange={setAdvancedFilters}
              showAssignedToFilter={!showOnlyAssigned}
              ticketCount={
                activeTab === 'overdue' ? overdueTickets.length
                : activeTab === 'closed' ? filteredClosedTickets.length
                : activeTab === 'individual' ? filteredIndividualAssignments.length
                : filteredTickets.length
              }
              totalBalance={displayedTicketsBalance}
            />
          </div>
        )}

        {/* Right Content Area */}
        <div className="flex-1 overflow-y-auto p-6">
          {activeTab === 'create' && !showOnlyAssigned && (
            <div className="p-6">
              <h2 className="text-xl font-semibold mb-6">Create New Collection Ticket</h2>

              <div className="space-y-6">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Customer {customers.length > 0 && <span className="text-gray-500 text-xs">({customers.length} available)</span>}
                  </label>
                  <div className="relative" ref={dropdownRef}>
                    <input
                      type="text"
                      placeholder="Type to search or click to see all customers..."
                      value={searchTerm}
                      onChange={(e) => {
                        setSearchTerm(e.target.value);
                        setSelectedCustomer('');
                        setSelectedCustomerInfo(null);
                        setShowCustomerDropdown(true);
                      }}
                      onFocus={() => {
                        setShowCustomerDropdown(true);
                      }}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    />

                    {showCustomerDropdown && (
                      <div className="absolute z-50 w-full mt-1 bg-white border-2 border-blue-500 rounded-lg shadow-2xl max-h-80 overflow-y-auto">
                        {loadingCustomers ? (
                          <div className="px-4 py-8 text-gray-500 text-center">
                            <div className="animate-pulse">Loading customers...</div>
                          </div>
                        ) : filteredCustomers.length > 0 ? (
                          <>
                            <div className="sticky top-0 bg-gray-50 px-4 py-2 text-xs text-gray-600 border-b">
                              Showing {Math.min(filteredCustomers.length, 100)} of {filteredCustomers.length} customers
                            </div>
                            {filteredCustomers.slice(0, 100).map((customer) => (
                              <button
                                key={customer.customer_id}
                                onClick={() => handleCustomerSelect(customer.customer_id)}
                                className="w-full px-4 py-3 text-left hover:bg-blue-50 border-b border-gray-100 last:border-b-0 transition-colors"
                              >
                                <div className="font-medium text-gray-900">{customer.customer_name}</div>
                                <div className="text-sm text-gray-500">ID: {customer.customer_id}</div>
                                <div className="text-sm text-red-600 font-semibold">
                                  Balance: {fmtMoney(customer.balance)}
                                </div>
                              </button>
                            ))}
                          </>
                        ) : customers.length === 0 ? (
                          <div className="px-4 py-8 text-gray-500 text-center">
                            <div className="text-red-600 font-semibold mb-2">No customers loaded</div>
                            <div className="text-sm">Please check your database connection</div>
                          </div>
                        ) : (
                          <div className="px-4 py-8 text-gray-500 text-center">
                            <div className="font-semibold mb-2">No customers match "{searchTerm}"</div>
                            <div className="text-sm">Try a different search term</div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  {selectedCustomer && selectedCustomerData && (
                    <div className="mt-2 p-3 bg-blue-50 rounded-lg border border-blue-200">
                      <p className="font-semibold text-blue-900">{selectedCustomerData.customer_name}</p>
                      <p className="text-sm text-blue-700">Balance: {fmtMoney(selectedCustomerData.balance)}</p>
                    </div>
                  )}
                </div>

                {/* Same filter panel as the Customer page; changing anything here
                    re-queries and re-selects the matching set. */}
                {selectedCustomer && (
                  <div>
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-sm font-medium text-gray-700">Narrow the invoices</span>
                      <div className="flex rounded-lg overflow-hidden border border-gray-300">
                        {([
                          { v: 'open-invoices', label: 'Open' },
                          { v: 'balanced-invoices', label: 'Balanced' },
                          { v: 'paid-invoices', label: 'Paid' },
                        ] as Array<{ v: InvoiceTab; label: string }>).map(opt => (
                          <button
                            key={opt.v}
                            type="button"
                            onClick={() => {
                              setCreateTab(opt.v);
                              loadCustomerInvoices(selectedCustomer, { tab: opt.v, selectAll: true });
                            }}
                            className={`px-3 py-1 text-xs transition-colors ${
                              createTab === opt.v
                                ? 'bg-blue-600 text-white font-semibold'
                                : 'bg-white text-gray-600 hover:bg-blue-50'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer ml-auto">
                        <input
                          type="checkbox"
                          checked={createExcludeCM}
                          onChange={(e) => {
                            setCreateExcludeCM(e.target.checked);
                            loadCustomerInvoices(selectedCustomer, { excludeCreditMemos: e.target.checked, selectAll: true });
                          }}
                          className="h-3.5 w-3.5 text-blue-600 focus:ring-blue-500 border-gray-300 rounded"
                        />
                        Exclude credit memos
                      </label>
                    </div>
                    <InvoiceFilterPanel
                      filters={createFilters}
                      onFiltersChange={handleCreateFiltersChange}
                      activeTab={createTab}
                      compact
                      title="Invoice Filters"
                    />
                  </div>
                )}

                {selectedCustomer && loadingInvoices && (
                  <div className="flex items-center gap-2 text-sm text-gray-500 py-3">
                    <div className="animate-spin h-4 w-4 border-2 border-blue-500 border-t-transparent rounded-full" />
                    Loading invoices…
                  </div>
                )}
                {selectedCustomer && !loadingInvoices && customerInvoices.length === 0 && (
                  <div className="text-sm text-gray-500 py-3">
                    No invoices match these filters for this customer.
                  </div>
                )}
                {customerInvoices.length > 0 && (
                  <div>
                    {hasActiveInvoiceFilters(createFilters) && (
                      <div className="mb-2 px-3 py-1.5 bg-blue-50 border border-blue-200 rounded text-xs text-blue-800">
                        Filtered by <span className="font-semibold">{describeInvoiceFilters(createFilters, createTab)}</span>
                        {' '}— {customerInvoices.length} match
                        {', '}
                        <span className="font-semibold">
                          ${customerInvoices
                            .filter(i => selectedInvoicesForTicket.includes(i.reference_number))
                            .reduce((s, i) => s + (Number(i.balance) || 0), 0)
                            .toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>{' '}selected
                      </div>
                    )}
                    <div className="flex items-center justify-between mb-2">
                      <label className="block text-sm font-medium text-gray-700">
                        Select Invoices ({selectedInvoicesForTicket.length} selected)
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer text-sm text-blue-600 hover:text-blue-800">
                        <input
                          type="checkbox"
                          checked={customerInvoices.length > 0 && selectedInvoicesForTicket.length === customerInvoices.length}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedInvoicesForTicket(customerInvoices.map(inv => inv.reference_number));
                            } else {
                              setSelectedInvoicesForTicket([]);
                            }
                          }}
                          className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded"
                        />
                        Select All
                      </label>
                    </div>
                    <div className="border border-gray-300 rounded-lg max-h-64 overflow-y-auto">
                      {customerInvoices.map((invoice) => (
                        <label
                          key={invoice.reference_number}
                          className="flex items-center p-3 hover:bg-gray-50 border-b border-gray-100 last:border-b-0 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={selectedInvoicesForTicket.includes(invoice.reference_number)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedInvoicesForTicket([...selectedInvoicesForTicket, invoice.reference_number]);
                              } else {
                                setSelectedInvoicesForTicket(selectedInvoicesForTicket.filter(ref => ref !== invoice.reference_number));
                              }
                            }}
                            className="mr-3 h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded"
                          />
                          <div className="flex-1">
                            <div className="font-medium text-gray-900">{invoice.reference_number}</div>
                            <div className="text-sm text-gray-500">{invoice.description}</div>
                            <div className="text-sm text-gray-500">
                              Date: {formatDateUtil(invoice.date)} | Due: {formatDateUtil(invoice.due_date)}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-sm text-gray-500">Amount: {fmtMoney(invoice.amount)}</div>
                            <div className="font-semibold text-red-600">Balance: {fmtMoney(invoice.balance)}</div>
                          </div>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Assign to Collector
                    </label>
                    <select
                      value={selectedCollector}
                      onChange={(e) => setSelectedCollector(e.target.value)}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    >
                      <option value="">Select collector...</option>
                      {collectors.map((collector) => (
                        <option key={collector.id} value={collector.id}>
                          {collector.full_name} ({collector.email})
                        </option>
                      ))}
                    </select>

                    {/* Share the same ticket with more collectors. Each one sees
                        it under My Assignments; the sharing is shown openly. */}
                    {selectedCollector && (
                      <div className="mt-2">
                        <p className="text-xs font-medium text-gray-600 mb-1.5">
                          Also share with {extraCollectors.length > 0 && (
                            <span className="text-teal-700">({extraCollectors.length} selected)</span>
                          )}
                        </p>
                        <div className="border border-gray-200 rounded-lg max-h-32 overflow-y-auto divide-y divide-gray-100">
                          {collectors.filter(c => c.id !== selectedCollector).map((c) => (
                            <label key={c.id} className="flex items-center gap-2 px-2 py-1.5 text-sm hover:bg-gray-50 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={extraCollectors.includes(c.id)}
                                onChange={(e) => setExtraCollectors(prev =>
                                  e.target.checked ? [...prev, c.id] : prev.filter(x => x !== c.id)
                                )}
                                className="h-3.5 w-3.5 text-teal-600 border-gray-300 rounded focus:ring-teal-500"
                              />
                              <span className="text-gray-800 truncate">{c.full_name}</span>
                              <span className="text-gray-400 text-xs truncate">{c.email}</span>
                            </label>
                          ))}
                        </div>
                        {extraCollectors.length > 0 && (
                          <p className="text-[11px] text-teal-700 mt-1">
                            This ticket will be shared between {extraCollectors.length + 1} collectors
                            and appear under each of their My Assignments.
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Priority
                    </label>
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value)}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    >
                      <option value="urgent">Urgent</option>
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Ticket Type
                    </label>
                    <select
                      value={ticketType}
                      onChange={(e) => setTicketType(e.target.value)}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    >
                      {ticketTypeOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Due Date (Optional)
                    </label>
                    <input
                      type="date"
                      value={ticketDueDate}
                      onChange={(e) => setTicketDueDate(e.target.value)}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    />
                  </div>
                </div>

                <DueDateReminders
                  dueDate={ticketDueDate}
                  plan={dueReminderPlan}
                  onChange={setDueReminderPlan}
                  label="Remind me before this ticket is due"
                />

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Notes (Optional)
                  </label>
                  <textarea
                    value={ticketNotes}
                    onChange={(e) => setTicketNotes(e.target.value)}
                    rows={4}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none"
                    placeholder="Add any notes or context for this ticket..."
                  />
                </div>

                <div className="flex justify-end gap-3">
                  <button
                    onClick={resetCreateForm}
                    className="px-6 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 font-medium"
                  >
                    Reset
                  </button>
                  <button
                    onClick={handleCreateTicket}
                    disabled={creating || !selectedCustomer || !selectedCollector || selectedInvoicesForTicket.length === 0}
                    className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                  >
                    {creating ? (
                      <>
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                        Creating...
                      </>
                    ) : (
                      <>
                        <Plus className="w-5 h-5" />
                        Create Ticket
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}

          {(showOnlyAssigned || activeTab === 'tickets' || activeTab === 'overdue' || activeTab === 'closed') && (
            <div data-tour="ticket-search">
              {selectedInvoices.size > 0 && (
                <div className="mb-4">
                  <BatchActionToolbar
                    selectedCount={selectedInvoices.size}
                    totalCount={totalInvoiceCount}
                    showBatchColorMenu={showBatchColorMenu}
                    colorOptions={colorOptions}
                    processingBatch={processingBatch}
                    onToggleSelectAll={toggleSelectAll}
                    onToggleBatchColorMenu={() => setShowBatchColorMenu(!showBatchColorMenu)}
                    onBatchColorChange={handleBatchColorChange}
                    onBatchAddNote={() => setShowBatchNoteModal(true)}
                  />
                </div>
              )}

              <div className="space-y-4" data-tour="ticket-list">
                {(() => {
                  const emptyMessage = activeTab === 'overdue'
                    ? 'No overdue tickets'
                    : activeTab === 'closed'
                      ? closedTickets.length === 0
                        ? 'No closed tickets'
                        : 'No closed tickets match your filters'
                      : tickets.length === 0
                        ? showOnlyAssigned
                          ? 'No tickets assigned to you'
                          : 'No tickets found'
                        : 'No tickets match your filters';

                  return loading ? (
                    <div className="space-y-4 animate-pulse">
                      {[0, 1, 2, 3].map(i => (
                        <div key={i} className="bg-white rounded-lg border border-gray-200 p-4">
                          <div className="flex items-center justify-between mb-3">
                            <div className="flex items-center gap-3">
                              <div className="w-4 h-4 bg-gray-100 rounded" />
                              <div className="h-4 w-28 bg-gray-200 rounded" />
                              <div className="h-5 w-16 bg-gray-100 rounded-full" />
                            </div>
                            <div className="h-5 w-20 bg-gray-100 rounded" />
                          </div>
                          <div className="h-4 w-56 bg-gray-200 rounded mb-2" />
                          <div className="h-3 w-80 max-w-full bg-gray-100 rounded" />
                        </div>
                      ))}
                    </div>
                  ) : displayTickets.length === 0 ? (
                    <div className="text-center py-12">
                      <TicketIcon className="w-12 h-12 text-gray-400 mx-auto mb-4" />
                      <p className="text-gray-500">{emptyMessage}</p>
                    </div>
                  ) : (
                    <>
                      <div className="flex justify-end">
                        <TicketSortControl sort={ticketSort} onChange={setTicketSort} />
                      </div>
                      <TicketBatchActionToolbar
                        selectedCount={selectedTickets.size}
                        totalCount={displayTickets.length}
                        statusOptions={statusOptions}
                        processing={processingBulkTickets}
                        onToggleSelectAll={toggleSelectAllTickets}
                        onClearSelection={() => setSelectedTickets(new Set())}
                        onBatchStatusChange={handleBulkTicketStatusChange}
                        onBatchPriorityChange={handleBulkTicketPriorityChange}
                        onBatchDelete={handleBulkDeleteTickets}
                      />
                      {displayTickets.map(ticket => (
                        <TicketCard
                          key={ticket.ticket_id}
                          ticket={ticket}
                          selectedInvoices={selectedInvoices}
                          changingColorForInvoice={changingColorForInvoice}
                          changingTicketStatus={changingTicketStatus}
                          changingTicketPriority={changingTicketPriority}
                          statusOptions={statusOptions}
                          colorOptions={colorOptions}
                          onToggleInvoiceSelection={toggleInvoiceSelection}
                          onSelectAllInTicket={handleSelectAllInTicket}
                          onColorChange={handleColorChange}
                          onToggleColorPicker={setChangingColorForInvoice}
                          onOpenMemo={handleOpenMemo}
                          onTicketStatusChange={handleTicketStatusChange}
                          onTicketPriorityChange={handleTicketPriorityChange}
                          onPromiseDateSet={loadTickets}
                          onOpenTicketMemo={handleOpenTicketMemo}
                          onOpenTicketReminder={handleOpenTicketReminder}
                          onOpenInvoiceReminder={handleOpenInvoiceReminder}
                          onAddInvoices={handleAddInvoicesToTicket}
                          onRemoveInvoice={handleRemoveInvoiceFromTicket}
                          onDeleteTicket={handleDeleteTicket}
                          deletingTicket={deletingTicketId === ticket.ticket_id}
                          isTicketSelected={selectedTickets.has(ticket.ticket_id)}
                          onToggleTicketSelection={toggleTicketSelection}
                        />
                      ))}
                    </>
                  );
                })()}
              </div>
            </div>
          )}

          {activeTab === 'individual' && (
            <div>
              <div className="mb-4">
                <BatchActionToolbar
                  selectedCount={selectedInvoices.size}
                  totalCount={totalInvoiceCount}
                  showBatchColorMenu={showBatchColorMenu}
                  colorOptions={colorOptions}
                  processingBatch={processingBatch}
                  onToggleSelectAll={toggleSelectAll}
                  onToggleBatchColorMenu={() => setShowBatchColorMenu(!showBatchColorMenu)}
                  onBatchColorChange={handleBatchColorChange}
                  onBatchAddNote={() => setShowBatchNoteModal(true)}
                />
              </div>

              <div className="space-y-4">
                {filteredIndividualAssignments.length === 0 ? (
                  <div className="text-center py-12">
                    <FileText className="w-12 h-12 text-gray-400 mx-auto mb-4" />
                    <p className="text-gray-500">
                      {individualAssignments.length === 0
                        ? showOnlyAssigned
                          ? 'No individual invoices assigned to you'
                          : 'No individual invoices found'
                        : 'No invoices match your filters'
                      }
                    </p>
                  </div>
                ) : (
                  filteredIndividualAssignments.map(invoice => (
                    <IndividualInvoiceCard
                      key={invoice.invoice_reference_number}
                      invoice={invoice}
                      isSelected={selectedInvoices.has(invoice.invoice_reference_number)}
                      showColorPicker={changingColorForInvoice === invoice.invoice_reference_number}
                      colorOptions={colorOptions}
                      onToggleSelection={() => toggleInvoiceSelection(invoice.invoice_reference_number)}
                      onColorChange={(color) => handleColorChange(invoice.invoice_reference_number, color)}
                      onToggleColorPicker={() => setChangingColorForInvoice(
                        changingColorForInvoice === invoice.invoice_reference_number ? null : invoice.invoice_reference_number
                      )}
                      onOpenMemo={() => handleOpenMemo(invoice)}
                      onOpenReminder={() => handleOpenInvoiceReminder(invoice)}
                    />
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {memoModalInvoice && (
        <InvoiceMemoModal
          invoice={memoModalInvoice}
          onClose={() => setMemoModalInvoice(null)}
          onUpdate={() => {
            setMemoModalInvoice(null);
            loadTickets();
          }}
        />
      )}

      {ticketMemoModal && (
        <TicketMemoModal
          ticket={ticketMemoModal}
          onClose={() => setTicketMemoModal(null)}
        />
      )}

      {showBatchNoteModal && (
        <BatchNoteModal
          selectedCount={selectedInvoices.size}
          batchNote={batchNote}
          createReminder={createReminder}
          reminderDate={reminderDate}
          processingBatch={processingBatch}
          onBatchNoteChange={setBatchNote}
          onCreateReminderChange={setCreateReminder}
          onReminderDateChange={setReminderDate}
          onConfirm={handleBatchAddNote}
          onCancel={() => {
            setShowBatchNoteModal(false);
            setBatchNote('');
            setCreateReminder(false);
            setReminderDate('');
          }}
        />
      )}

      {promiseDateModalInvoice && (
        <PromiseDateModal
          invoiceNumber={promiseDateModalInvoice}
          onConfirm={handlePromiseDateConfirm}
          onCancel={() => setPromiseDateModalInvoice(null)}
        />
      )}

      {reminderModal && (
        <CreateReminderModal
          type={reminderModal.type}
          ticketId={reminderModal.ticketId}
          ticketNumber={reminderModal.ticketNumber}
          invoiceReference={reminderModal.invoiceReference}
          customerName={reminderModal.customerName}
          onClose={() => setReminderModal(null)}
          onSuccess={loadTickets}
        />
      )}

      {statusChangeModal && (
        <TicketStatusChangeModal
          ticketId={statusChangeModal.ticketId}
          ticketNumber={statusChangeModal.ticketNumber}
          currentStatus={statusChangeModal.currentStatus}
          newStatus={statusChangeModal.newStatus}
          currentStatusDisplay={statusChangeModal.currentStatusDisplay}
          newStatusDisplay={statusChangeModal.newStatusDisplay}
          onConfirm={confirmTicketStatusChange}
          onCancel={() => setStatusChangeModal(null)}
        />
      )}
    </div>
  );
}
