"use client";

import CapacityHint from "@/components/attendance/CapacityHint";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Plus,
  Trash2,
  X,
  AlertCircle,
  RefreshCw,
  Clock,
  Activity,
  Lock,
  CheckCircle2,
  Loader2,
  LayoutGrid,
  List,
  CalendarClock,
  ShieldCheck,
  Play,
  Send,
  RotateCcw,
  Timer,
  CheckSquare,
  ListChecks,
  Tags,
  Edit2,
  GitMerge,
  ListOrdered,
  ArrowRightLeft,
  Sparkles,
} from "lucide-react";
import { ListSkeleton, PendingCards, PendingRows } from "@/components/ui/Skeleton";
import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { Task, Client, Profile, TaskStage } from "@/types/database";
import { logAuditEvent } from "@/lib/audit";
import { useCurrentUser } from "@/components/layout/UserContext";
import { Modal, ConfirmDialog } from "@/components/ui/Modal";
import ClientPicker, { clientLabel } from "@/components/ui/ClientPicker";
import { useTaskCategories, CategoryBadge, TaskCategoriesManager } from "@/components/tasks/TaskCategories";
import ComplianceTools from "@/components/compliance/ComplianceTools";
import TaskChecklist from "@/components/tasks/TaskChecklist";
import BulkTaskBar from "@/components/tasks/BulkTaskBar";
import { LockedHint } from "@/components/plan/FeatureGate";
import { hasFeature } from "@/lib/features";
import SavedViews from "@/components/tasks/SavedViews";
import WorkQueue from "@/components/tasks/WorkQueue";
import ChatConversation from "@/components/chat/ChatConversation";
import ReminderSettingsButton from "@/components/tasks/ReminderSettings";
import { TransferDialog, TransferHistory, TransferRequestsBanner } from "@/components/tasks/TaskTransfer";
import { useRouter, useSearchParams } from "next/navigation";
import { formatDate, getInitials, localISODate, ordinal } from "@/lib/format";
import { RECURRENCES, recurrenceLabel } from "@/lib/tasks/recurrence";
import Combobox, { type ComboOption } from "@/components/ui/Combobox";
import ClientContact from "@/components/ui/ClientContact";
import { FeedbackTemplatesManager, TemplateChips, useFeedbackTemplates } from "@/components/tasks/FeedbackTemplates";
import { EmptyArt } from "@/components/ui/Decor";
import { ROW_PAGE, ShowMore } from "@/components/ui/kit";
import { useUrlIntent } from "@/lib/useUrlIntent";
import { PersonAvatar } from "@/components/ui/Avatar";

type TaskRow = Omit<Task, "category"> & Record<string, any>;
type ClientRow = Client & Record<string, any>;
type ProfileRow = Profile & Record<string, any>;
type TaskType = {
  id: string;
  name: string;
  category: string;
  default_recurrence: string;
  statutory_day: number | null;
  statutory_month_offset: number;
  internal_buffer_days: number;
  default_estimate_minutes: number | null;
  is_active: boolean;
};

const STAGES: TaskStage[] = ["Assigned", "In Progress", "Submitted for Review", "Changes Required", "Approved"];
const PRIORITIES = ["Low", "Medium", "High"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const STAGE_STYLES: Record<string, string> = {
  Assigned: "bg-slate-100 text-slate-700 border-slate-200",
  "In Progress": "bg-blue-50 text-blue-700 border-blue-200",
  "Submitted for Review": "bg-violet-50 text-violet-700 border-violet-200",
  "Changes Required": "bg-amber-50 text-amber-700 border-amber-200",
  Approved: "bg-emerald-50 text-emerald-700 border-emerald-200",
};
const STAGE_DOTS: Record<string, string> = {
  Assigned: "bg-slate-400",
  "In Progress": "bg-blue-500",
  "Submitted for Review": "bg-violet-500",
  "Changes Required": "bg-amber-500",
  Approved: "bg-emerald-500",
};
const PRIORITY_DOTS: Record<string, string> = { High: "bg-rose-500", Medium: "bg-amber-400", Low: "bg-slate-300" };

const inputClass =
  "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm shadow-sm outline-none transition focus:border-navy focus:ring-2 focus:ring-navy/15 disabled:bg-surface-alt disabled:text-text-muted";
const labelClass = "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-text-muted";

/* ---------------- Helpers ---------------- */

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso.slice(0, 10)) - Date.parse(fromIso.slice(0, 10))) / 86400000);
}
// Completed tasks older than this stay in the database until someone asks for them.
const COMPLETED_WINDOW_DAYS = 90;

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return localISODate(new Date(y, m - 1, d + days));
}
function clampDate(y: number, monthIndex: number, day: number): string {
  const last = new Date(y, monthIndex + 1, 0).getDate();
  return localISODate(new Date(y, monthIndex, Math.min(day, last)));
}
function formatMinutes(mins: number): string {
  const m = Math.max(0, Math.round(mins || 0));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
}
function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${formatDate(localISODate(d))} ${d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
}
function parsePeriodMonth(p: string): { y: number; m: number } | null {
  const mm = String(p || "").trim().match(/^([A-Za-z]{3}) (\d{4})$/);
  if (!mm) return null;
  const idx = MONTHS.findIndex((x) => x.toLowerCase() === mm[1].toLowerCase());
  return idx < 0 ? null : { y: Number(mm[2]), m: idx };
}
/** Statutory + internal deadline from a task type's rule. */
function deadlinesFor(t: TaskType, period: string, today: string): { statutory: string; internal: string } | null {
  if (!t.statutory_day) return null;
  const pm = parsePeriodMonth(period);
  let statutory: string;
  if (pm) {
    statutory = clampDate(pm.y, pm.m + (t.statutory_month_offset || 0), t.statutory_day);
  } else {
    const [y, m] = today.split("-").map(Number);
    statutory = clampDate(y, m - 1, t.statutory_day);
    if (statutory < today) statutory = clampDate(y, m, t.statutory_day);
  }
  let internal = addDays(statutory, -(t.internal_buffer_days ?? 3));
  if (internal < today && statutory >= today) internal = today;
  return { statutory, internal };
}
function ruleText(t: TaskType): string {
  if (!t.statutory_day) return "—";
  const off = t.statutory_month_offset || 0;
  const when = off === 0 ? "same month" : off === 1 ? "next month" : `${off} months later`;
  return `${ordinal(t.statutory_day)} of ${when}`;
}
function periodSuggestions(today: string): string[] {
  const [y, m] = today.split("-").map(Number);
  const months = [-2, -1, 0, 1].map((o) => {
    const d = new Date(y, m - 1 + o, 1);
    return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  });
  const fy = m >= 4 ? y : y - 1;
  const fyLabel = (s: number) => `FY ${s}-${String((s + 1) % 100).padStart(2, "0")}`;
  const q = Math.floor(((m - 4 + 12) % 12) / 3) + 1;
  const prevQ = q === 1 ? `Q4 ${fyLabel(fy - 1)}` : `Q${q - 1} ${fyLabel(fy)}`;
  return [...months, `Q${q} ${fyLabel(fy)}`, prevQ, fyLabel(fy), fyLabel(fy - 1)];
}
function splitMinutes(total?: number | null): [string, string] {
  if (!total) return ["", ""];
  return [String(Math.floor(total / 60)), String(total % 60)];
}
function joinMinutes(h: string, m: string): number | null {
  const total = Math.round(Number(h || 0) * 60 + Number(m || 0));
  return total > 0 ? total : null;
}

/* ---------------- Page ---------------- */

export default function TasksPage() {
  const currentUser = useCurrentUser();
  const me = currentUser?.id || "";
  const isAdmin = !!currentUser?.isAdmin;
  const canBulk = isAdmin && hasFeature(currentUser, "bulk_actions");
  const planHasReview = hasFeature(currentUser, "maker_checker");
  const isReviewerUser = !!currentUser?.isReviewer;
  const [rowLimit, setRowLimit] = useState(ROW_PAGE);
  const [supabase] = useState(() => createClient());

  // Editable categories
  const { categories: categoryRows, activeNames: CATEGORIES, colorOf, reload: reloadCategories } = useTaskCategories();
  const [categoriesOpen, setCategoriesOpen] = useState(false);

  // Deep links from notifications: /tasks?task=<id> and /tasks?view=queue
  const router = useRouter();
  const searchParams = useSearchParams();
  const taskParam = searchParams.get("task");
  const viewParam = searchParams.get("view");
  const staffParam = searchParams.get("staff");

  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [team, setTeam] = useState<ProfileRow[]>([]);
  const [taskTypes, setTaskTypes] = useState<TaskType[]>([]);
  const [loading, setLoading] = useState(true);

  // View & Filters
  const [view, setView] = useState<"list" | "board" | "queue">("list");
  const [scope, setScope] = useState<"mine" | "review" | "all">(isAdmin ? "all" : "mine");
  const [search, setSearch] = useState("");
  const [filterStage, setFilterStage] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [filterClient, setFilterClient] = useState("");
  const [filterRecurring, setFilterRecurring] = useState("");
  const [filterStaff, setFilterStaff] = useState("");
  const [filterDue, setFilterDue] = useState("");

  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [taskTimeline, setTaskTimeline] = useState<any[]>([]);
  const [loadingTimeline, setLoadingTimeline] = useState(false);

  // Form State
  const [taskTypeId, setTaskTypeId] = useState("");
  const [title, setTitle] = useState("");
  const [period, setPeriod] = useState("");
  const [clientId, setClientId] = useState("");
  const [organisation, setOrganisation] = useState("");
  const [category, setCategory] = useState<string>("Other");
  const [dueDate, setDueDate] = useState("");
  const [officialDueDate, setOfficialDueDate] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [reviewerId, setReviewerId] = useState("");
  const [priority, setPriority] = useState("Medium");
  const [stage, setStage] = useState<TaskStage>("Assigned");
  const [recurrence, setRecurrence] = useState("None");
  const [notes, setNotes] = useState("");
  const [reviewComments, setReviewComments] = useState("");
  const [notifyClient, setNotifyClient] = useState(true);
  const [estHours, setEstHours] = useState("");
  const [estMinutes, setEstMinutes] = useState("");

  // Transfers
  const [transferMode, setTransferMode] = useState<null | "request" | "direct">(null);
  const [transferKey, setTransferKey] = useState(0);

  // Time logs
  const [timeLogs, setTimeLogs] = useState<any[]>([]);
  const [logHours, setLogHours] = useState("");
  const [logMinutes, setLogMinutes] = useState("");
  const [logDate, setLogDate] = useState(localISODate());
  const [logDesc, setLogDesc] = useState("");
  const [logBillable, setLogBillable] = useState(true);
  const [logSaving, setLogSaving] = useState(false);

  const [complianceOpen, setComplianceOpen] = useState(false);

  // Task list manager (admin)
  const [typesOpen, setTypesOpen] = useState(false);
  const [typeEditingId, setTypeEditingId] = useState<string | null>(null);
  const [typeFormOpen, setTypeFormOpen] = useState(false);
  const { templates: feedbackTemplates, reload: reloadFeedbackTemplates } = useFeedbackTemplates();
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [typeQuery, setTypeQuery] = useState("");
  const [tName, setTName] = useState("");
  const [tCategory, setTCategory] = useState("GST");
  const [tRecurrence, setTRecurrence] = useState("Monthly");
  const [tDay, setTDay] = useState("");
  const [tOffset, setTOffset] = useState(1);
  const [tBuffer, setTBuffer] = useState(3);
  const [tEstH, setTEstH] = useState("");
  const [tEstM, setTEstM] = useState("");
  const [typeSaving, setTypeSaving] = useState(false);
  const [typeError, setTypeError] = useState("");
  const [typeSearch, setTypeSearch] = useState("");
  const [showInactiveTypes, setShowInactiveTypes] = useState(false);
  const [mergeFrom, setMergeFrom] = useState<TaskType | null>(null);
  const [mergeInto, setMergeInto] = useState("");

  const today = localISODate();
  const periodOptions = useMemo(() => periodSuggestions(today), [today]);
  const [showAllCompleted, setShowAllCompleted] = useState(false);
  // Reloads after a save come from many handlers; they read the choice from here.
  const showAllCompletedRef = useRef(false);

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    if (staffParam === "unassigned") {
      setScope("all");
      setView("list");
      setFilterStaff("__none");
      router.replace("/tasks");
    }
  }, [staffParam]);

  useEffect(() => {
    if (viewParam === "queue") {
      setView("queue");
      router.replace("/tasks");
    }
  }, [viewParam]);

  useEffect(() => {
    if (!taskParam || loading) return;
    const target = tasks.find((x) => x.id === taskParam);
    if (target) {
      openModal(target);
      router.replace("/tasks");
      return;
    }
    // Links can point at a task completed long ago, which is not in the loaded list.
    supabase
      .from("tasks")
      .select("*")
      .eq("id", taskParam)
      .maybeSingle()
      .then(({ data }) => {
        if (data) {
          setTasks((prev) => (prev.some((x) => x.id === data.id) ? prev : [...prev, data as TaskRow]));
          openModal(data as TaskRow);
        }
        router.replace("/tasks");
      });
  }, [taskParam, loading, tasks]);

  function showAllCompletedTasks() {
    showAllCompletedRef.current = true;
    setShowAllCompleted(true);
    loadData(false);
  }

  function showToast(type: "success" | "error", message: string) {
    setToast({ type, message });
    window.setTimeout(() => setToast(null), 4500);
  }

  async function loadTaskTypes() {
    const { data } = await supabase.from("task_types").select("*").order("category", { ascending: true }).order("name", { ascending: true });
    setTaskTypes((data || []) as TaskType[]);
  }

  async function loadData(showSpinner = true) {
    if (!me) return;
    if (showSpinner) setLoading(true);

    const scoped = <Q extends { or: (filter: string) => Q }>(q: Q) => (isAdmin ? q : q.or(`assigned_to.eq.${me},reviewer_id.eq.${me}`));
    const since = addDays(today, -COMPLETED_WINDOW_DAYS);

    const [openRes, doneRes, cRes, pRes] = await Promise.all([
      fetchAll<TaskRow>((from, to) =>
        scoped(supabase.from("tasks").select("*").neq("stage", "Approved")).order("due_date", { ascending: true }).order("id").range(from, to)
      ),
      fetchAll<TaskRow>((from, to) => {
        let q = scoped(supabase.from("tasks").select("*").eq("stage", "Approved"));
        if (!showAllCompletedRef.current) q = q.or(`stage_changed_at.gte.${since},and(stage_changed_at.is.null,due_date.gte.${since})`);
        return q.order("due_date", { ascending: true }).order("id").range(from, to);
      }),
      fetchAll<ClientRow>((from, to) =>
        supabase.from("clients").select("id, name, email, phone, pan, gstin, organization_name, status").order("name", { ascending: true }).order("id").range(from, to)
      ),
      supabase.from("profiles").select("id, name, email, role, is_active, is_reviewer").order("name", { ascending: true }),
      loadTaskTypes(),
    ]);

    if (openRes.error || doneRes.error) showToast("error", "Could not load tasks. Please refresh the page.");
    else {
      // Open work first (earliest deadline on top), then completed work, most recently approved first
      const open = [...openRes.data].sort((a, b) => String(a.due_date || "9999").localeCompare(String(b.due_date || "9999")));
      const done = [...doneRes.data].sort((a, b) => String(b.stage_changed_at || b.due_date || "").localeCompare(String(a.stage_changed_at || a.due_date || "")));
      setTasks([...open, ...done]);
    }
    if (!cRes.error) setClients(cRes.data);
    if (pRes.data) setTeam(pRes.data as ProfileRow[]);
    setLoading(false);
  }

  async function loadTaskTimeline(taskId: string) {
    setLoadingTimeline(true);
    const [logsRes, timeRes] = await Promise.all([
      supabase.from("audit_logs").select("*").eq("entity", "TASKS").eq("entity_id", taskId).order("timestamp", { ascending: false }),
      supabase.from("time_logs").select("*").eq("task_id", taskId).order("log_date", { ascending: false }),
    ]);
    setTaskTimeline(logsRes.data || []);
    setTimeLogs(timeRes.data || []);
    setLoadingTimeline(false);
  }

  const clientById = useMemo(() => Object.fromEntries(clients.map((c) => [String(c.id), c])), [clients]);
  const teamById = useMemo(() => Object.fromEntries(team.map((t) => [String(t.id), t])), [team]);
  const typeById = useMemo(() => Object.fromEntries(taskTypes.map((t) => [t.id, t])), [taskTypes]);
  const nameOf = (id?: string) => (id ? teamById[String(id)]?.name || "" : "");
  const activeTeam = team.filter((t) => t.is_active !== false);
  const reviewers = team.filter((t) => t.is_active !== false && (t.role === "admin" || t.role === "reviewer" || t.is_reviewer));
  const titleOf = (t: TaskRow) => `${t.title}${t.period ? ` · ${t.period}` : ""}`;
  const clientTextOf = (t: TaskRow) => (clientById[t.client_id] ? clientLabel(clientById[t.client_id]) : t.organisation || "Internal");

  const typeGroups = useMemo(() => {
    const groups: Record<string, TaskType[]> = {};
    taskTypes
      .filter((t) => t.is_active || t.id === taskTypeId)
      .forEach((t) => {
        (groups[t.category || "Other"] = groups[t.category || "Other"] || []).push(t);
      });
    return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b));
  }, [taskTypes, taskTypeId]);

  const taskCountByType = useMemo(() => {
    const map: Record<string, number> = {};
    tasks.forEach((t) => {
      if (t.task_type_id) map[t.task_type_id] = (map[t.task_type_id] || 0) + 1;
    });
    return map;
  }, [tasks]);

  function dueInfo(date?: string, done?: boolean): { label: string; cls: string } {
    if (!date) return { label: "", cls: "text-text-muted" };
    if (done) return { label: "", cls: "text-text-muted" };
    const d = daysBetween(today, date);
    if (d < 0) return { label: `${-d}d overdue`, cls: "text-rose-600" };
    if (d === 0) return { label: "Due today", cls: "text-amber-600" };
    if (d <= 3) return { label: `${d}d left`, cls: "text-amber-600" };
    return { label: `${d}d left`, cls: "text-text-muted" };
  }

  /* ---------------- Analytics & filtering ---------------- */

  const scopedTasks = useMemo(() => {
    if (scope === "mine") return tasks.filter((t) => t.assigned_to === me);
    if (scope === "review") return tasks.filter((t) => t.reviewer_id === me || (isAdmin && t.stage === "Submitted for Review"));
    return tasks;
  }, [tasks, scope, me, isAdmin]);

  const stats = useMemo(() => {
    const open = scopedTasks.filter((t) => t.stage !== "Approved");
    const weekAhead = addDays(today, 7);
    return {
      open: open.length,
      overdue: open.filter((t) => t.due_date && t.due_date < today).length,
      statutoryWeek: open.filter((t) => t.official_due_date && t.official_due_date >= today && t.official_due_date <= weekAhead).length,
      statutoryBreached: open.filter((t) => t.official_due_date && t.official_due_date < today).length,
      awaitingReview: tasks.filter((t) => t.stage === "Submitted for Review" && (isAdmin || t.reviewer_id === me)).length,
      myActions: tasks.filter((t) => t.assigned_to === me && ["Assigned", "Changes Required"].includes(t.stage)).length,
    };
  }, [scopedTasks, tasks, today, me, isAdmin]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedTasks.filter((t) => {
      if (q) {
        const c = clientById[t.client_id];
        const hay = [t.title, t.period, t.notes, t.category, t.organisation, c?.name, c?.organization_name].filter(Boolean).join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterStage && t.stage !== filterStage) return false;
      if (filterCategory && t.category !== filterCategory) return false;
      if (filterClient && t.client_id !== filterClient) return false;
      if (filterStaff === "__none" ? !!t.assigned_to : !!filterStaff && String(t.assigned_to) !== filterStaff) return false;
      if (filterRecurring === "recurring" && (!t.recurrence || t.recurrence === "None")) return false;
      if (filterRecurring === "onetime" && t.recurrence && t.recurrence !== "None") return false;
      if (filterDue === "overdue" && !(t.stage !== "Approved" && t.due_date && t.due_date < today)) return false;
      if (filterDue === "statutory" && !(t.stage !== "Approved" && t.official_due_date && daysBetween(today, t.official_due_date) <= 7)) return false;
      return true;
    });
  }, [scopedTasks, search, filterStage, filterCategory, filterClient, filterStaff, filterRecurring, filterDue, clientById, today]);

  const hasFilters = !!(search || filterStage || filterCategory || filterClient || filterStaff || filterRecurring || filterDue);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const currentFilters = {
    scope,
    search,
    filterStage,
    filterCategory,
    filterClient,
    filterStaff,
    filterRecurring,
    filterDue,
  };
  function applySavedView(f: Record<string, string>) {
    if (f.scope === "mine" || f.scope === "review" || f.scope === "all") setScope(f.scope);
    setSearch(f.search || "");
    setFilterStage(f.filterStage || "");
    setFilterCategory(f.filterCategory || "");
    setFilterClient(f.filterClient || "");
    setFilterStaff(f.filterStaff || "");
    setFilterRecurring(f.filterRecurring || "");
    setFilterDue(f.filterDue || "");
  }
  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function clearFilters() {
    setSearch("");
    setFilterStage("");
    setFilterCategory("");
    setFilterClient("");
    setFilterStaff("");
    setFilterRecurring("");
    setFilterDue("");
  }

  /* ---------------- Permissions for the open task ---------------- */

  const isTaskReviewer = !!editingTask && editingTask.reviewer_id === me;
  const isTaskAssignee = !!editingTask && editingTask.assigned_to === me;
  const canEditCoreDetails = editingTask ? isAdmin || isTaskReviewer : isAdmin;
  const canReview = isAdmin || isTaskReviewer;
  const canManageThis = !!editingTask && (isAdmin || isTaskReviewer || editingTask.assigned_by === me);

  let availableStages: TaskStage[] = STAGES;
  if (editingTask && !canEditCoreDetails) {
    const current = editingTask.stage as TaskStage;
    if (current === "Assigned" || current === "Changes Required") availableStages = [current, "In Progress", "Submitted for Review"];
    else if (current === "In Progress") availableStages = ["In Progress", "Submitted for Review"];
    else availableStages = [current];
  }

  /* ---------------- Modal ---------------- */

  useUrlIntent(!loading && isAdmin, { onNew: () => openModal() });

  function openModal(task?: TaskRow) {
    setFormError("");
    setTaskTimeline([]);
    setTimeLogs([]);
    setLogHours("");
    setLogMinutes("");
    setLogDate(today);
    setLogDesc("");
    setLogBillable(true);
    setTransferMode(null);
    if (task) {
      setEditingTask(task);
      setTaskTypeId(task.task_type_id || "");
      setTitle(task.title || "");
      setPeriod(task.period || "");
      setClientId(task.client_id || "");
      setOrganisation(task.organisation || clientById[task.client_id]?.organization_name || "");
      setCategory(task.category || "Other");
      setDueDate(task.due_date || "");
      setOfficialDueDate(task.official_due_date || "");
      setAssignedTo(task.assigned_to || "");
      setReviewerId(task.reviewer_id || "");
      setPriority(task.priority || "Medium");
      setStage((task.stage || "Assigned") as TaskStage);
      setRecurrence(task.recurrence || "None");
      setNotes(task.notes || "");
      setReviewComments(task.review_comments || "");
      const [h, m] = splitMinutes(task.estimated_minutes);
      setEstHours(h);
      setEstMinutes(m);
      setNotifyClient(true);
      loadTaskTimeline(task.id);
    } else {
      setEditingTask(null);
      resetForm();
    }
    setIsModalOpen(true);
  }

  function closeModal() {
    if (saving) return;
    setIsModalOpen(false);
    setEditingTask(null);
    setTaskTimeline([]);
    setTimeLogs([]);
    setTransferMode(null);
    resetForm();
  }

  function resetForm() {
    setTaskTypeId("");
    setTitle("");
    setPeriod("");
    setClientId("");
    setOrganisation("");
    setCategory("Other");
    setDueDate("");
    setOfficialDueDate("");
    setAssignedTo("");
    setReviewerId("");
    setPriority("Medium");
    setStage("Assigned");
    setRecurrence("None");
    setNotes("");
    setReviewComments("");
    setEstHours("");
    setEstMinutes("");
    setNotifyClient(true);
  }

  function applyTypeDefaults(t: TaskType, nextPeriod: string) {
    const d = deadlinesFor(t, nextPeriod, today);
    if (d) {
      setOfficialDueDate(d.statutory);
      setDueDate(d.internal);
    }
  }

  function handleTypeChange(id: string) {
    if (id === "__legacy") return;
    if (!id) {
      setTaskTypeId("");
      setTitle("");
      return;
    }
    const t = typeById[id];
    if (!t) return;
    setTaskTypeId(id);
    setTitle(t.name);
    if (!editingTask) {
      setCategory(t.category || "Other");
      setRecurrence(t.default_recurrence || "None");
      applyTypeDefaults(t, period);
      if (!estHours && !estMinutes && t.default_estimate_minutes) {
        const [h, m] = splitMinutes(t.default_estimate_minutes);
        setEstHours(h);
        setEstMinutes(m);
      }
    }
  }

  function handlePeriodChange(value: string) {
    setPeriod(value);
    const t = typeById[taskTypeId];
    if (!editingTask && t) applyTypeDefaults(t, value);
  }

  function handleClientChange(id: string) {
    setClientId(id);
    setOrganisation(clientById[id]?.organization_name || "");
  }

  // Helper to send emails (runs in parallel, failures don't block the save)
  async function dispatchEmail(to: string, subject: string, body: string): Promise<boolean> {
    if (!to) return false;
    const formData = new FormData();
    formData.append("to", to);
    formData.append("subject", subject);
    formData.append("body", body);
    try {
      const res = await fetch("/api/send-email", { method: "POST", body: formData });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function saveTask(stageOverride?: TaskStage) {
    if (saving) return;
    setFormError("");

    const nextStage = stageOverride || stage;
    const cleanTitle = title.trim();
    const fullTitle = `${cleanTitle}${period.trim() ? ` · ${period.trim()}` : ""}`;
    const estimate = joinMinutes(estHours, estMinutes);

    if (!editingTask && !taskTypeId) return setFormError("Choose a task from the list.");
    if (!cleanTitle) return setFormError("Task title is required.");
    if (!dueDate) return setFormError("Please set the internal team deadline.");
    if (officialDueDate && dueDate > officialDueDate) return setFormError("The internal deadline must be on or before the statutory deadline.");
    if (reviewerId && reviewerId === assignedTo) return setFormError("The reviewer must be a different person from the assignee.");
    if (nextStage === "Changes Required" && !reviewComments.trim()) {
      return setFormError("Please write reviewer feedback before sending the task back for changes.");
    }

    const fullPayload = {
      task_type_id: taskTypeId || null,
      title: cleanTitle,
      period: period.trim() || null,
      client_id: clientId || null,
      organisation: organisation.trim(),
      category,
      due_date: dueDate,
      official_due_date: officialDueDate || null,
      assigned_to: assignedTo || null,
      reviewer_id: reviewerId || null,
      priority,
      stage: nextStage,
      recurrence,
      estimated_minutes: estimate,
      notes: notes.trim(),
      review_comments: reviewComments.trim(),
    };

    // Execution staff may only change the stage and their notes
    const payload = editingTask && !canEditCoreDetails ? { stage: nextStage, notes: notes.trim() } : fullPayload;

    const isNewTask = !editingTask;
    const isReassigned = !!editingTask && canEditCoreDetails && (assignedTo || null) !== (editingTask.assigned_to || null);
    const stageChangedTo = editingTask && nextStage !== editingTask.stage ? nextStage : null;

    setSaving(true);
    try {
      if (editingTask) {
        const { error } = await supabase.from("tasks").update(payload).eq("id", editingTask.id);
        if (error) throw error;

        const metadata: Record<string, any> = {};
        if (stageChangedTo) metadata.stage_changed_to = stageChangedTo;
        if (isReassigned) metadata.reassigned_to = nameOf(assignedTo) || "Unassigned";
        if (stageChangedTo === "Changes Required") metadata.feedback = reviewComments.trim().slice(0, 500);
        await logAuditEvent("UPDATE_TASK", "TASKS", editingTask.id, metadata);
      } else {
        const { data, error } = await supabase.from("tasks").insert([fullPayload]).select().single();
        if (error || !data) throw error || new Error("Could not create the task.");
        await logAuditEvent("CREATE_TASK", "TASKS", data.id, { title: fullTitle, stage: nextStage });
      }

      // --- WORKFLOW EMAIL ENGINE ---
      const assignee = teamById[String(assignedTo)];
      const reviewer = teamById[String(reviewerId)];
      const selectedClient = clientById[String(clientId)];
      const clientText = selectedClient ? clientLabel(selectedClient) : "Internal";
      const mails: Promise<boolean>[] = [];

      if ((isNewTask || isReassigned) && assignee?.email && assignedTo !== me) {
        mails.push(
          dispatchEmail(
            assignee.email,
            `New Task Assigned: ${fullTitle}`,
            `Hello ${assignee.name},\n\nYou have been assigned a new task: "${fullTitle}".\n\nClient: ${clientText}\nInternal deadline: ${formatDate(dueDate)}${officialDueDate ? `\nStatutory deadline: ${formatDate(officialDueDate)}` : ""}${estimate ? `\nEstimated time: ${formatMinutes(estimate)}` : ""}\nPriority: ${priority}\n\nPlease log into the portal and start when ready.`
          )
        );
      }
      if (isNewTask && notifyClient && selectedClient?.email) {
        mails.push(
          dispatchEmail(
            selectedClient.email,
            `Service Request Initiated: ${fullTitle}`,
            `Dear ${selectedClient.name},\n\nWe have initiated work on your request: "${fullTitle}". Our team will notify you upon completion.\n\nBest regards,\n${currentUser?.orgName || "Our team"}`
          )
        );
      }
      if (stageChangedTo === "Submitted for Review" && reviewer?.email) {
        mails.push(
          dispatchEmail(
            reviewer.email,
            `Task Ready for Review: ${fullTitle}`,
            `Hello ${reviewer.name},\n\nThe task "${fullTitle}" (${clientText}) was submitted for review by ${assignee?.name || "staff"}.\n\nPlease review it in your queue.`
          )
        );
      } else if (stageChangedTo === "Changes Required" && assignee?.email) {
        mails.push(
          dispatchEmail(
            assignee.email,
            `Task Needs Correction: ${fullTitle}`,
            `Hello ${assignee.name},\n\nYour submitted task "${fullTitle}" requires corrections.\n\nReviewer feedback: ${reviewComments.trim()}\n\nPlease revise and resubmit.`
          )
        );
      } else if (stageChangedTo === "Approved" && notifyClient && selectedClient?.email) {
        mails.push(
          dispatchEmail(
            selectedClient.email,
            `Task Completed: ${fullTitle}`,
            `Dear ${selectedClient.name},\n\nWe are pleased to inform you that your task "${fullTitle}" has been completed and verified.\n\nBest regards,\n${currentUser?.orgName || "Our team"}`
          )
        );
      }

      const sent = (await Promise.all(mails)).filter(Boolean).length;
      const nextNote = stageChangedTo === "Approved" && recurrence !== "None" ? " The next occurrence has been scheduled." : "";
      showToast(
        "success",
        `${isNewTask ? "Task created" : stageChangedTo ? `Task moved to ${stageChangedTo}` : "Task saved"}.${nextNote}${sent ? ` ${sent} notification${sent === 1 ? "" : "s"} sent.` : ""}`
      );

      setIsModalOpen(false);
      setEditingTask(null);
      resetForm();
      loadData(false);
    } catch (err: any) {
      setFormError(err?.message || "Could not save the task.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await saveTask();
  }

  async function handleDelete() {
    if (!editingTask) return;
    setActionBusy(true);
    const { error } = await supabase.from("tasks").delete().eq("id", editingTask.id);
    setActionBusy(false);
    setConfirmDelete(false);
    if (error) return showToast("error", error.message || "Could not delete this task.");
    logAuditEvent("DELETE_TASK", "TASKS", editingTask.id, { title: titleOf(editingTask) });
    showToast("success", "Task deleted.");
    setIsModalOpen(false);
    setEditingTask(null);
    loadData(false);
  }

  /* ---------------- Time logs ---------------- */

  const loggedMinutes = timeLogs.reduce((s, l) => s + Number(l.hours || 0) * 60, 0);
  const estimateNow = joinMinutes(estHours, estMinutes);

  async function addTimeLog(e: React.FormEvent) {
    e.preventDefault();
    if (!editingTask || logSaving) return;
    const hours = Number(logHours || 0) + Number(logMinutes || 0) / 60;
    if (!(hours > 0) || hours > 24) return showToast("error", "Enter between 1 minute and 24 hours.");
    if (!logDesc.trim()) return showToast("error", "Please describe the work done.");
    if (logDate > today) return showToast("error", "Time cannot be logged for a future date.");

    setLogSaving(true);
    const { error } = await supabase.from("time_logs").insert([
      {
        user_id: me,
        task_id: editingTask.id,
        client_id: editingTask.client_id || null,
        description: logDesc.trim(),
        hours: Math.round(hours * 100) / 100,
        log_date: logDate,
        is_billable: logBillable,
      },
    ]);
    setLogSaving(false);
    if (error) return showToast("error", error.message);

    await logAuditEvent("UPDATE_TASK", "TASKS", editingTask.id, { time_logged: formatMinutes(hours * 60) });
    setLogHours("");
    setLogMinutes("");
    setLogDesc("");
    loadTaskTimeline(editingTask.id);
    loadData(false);
  }

  async function deleteTimeLog(log: any) {
    const { error } = await supabase.from("time_logs").delete().eq("id", log.id);
    if (error) return showToast("error", "Could not remove this entry.");
    if (editingTask) loadTaskTimeline(editingTask.id);
    loadData(false);
  }

  /* ---------------- Task list manager (admin) ---------------- */

  function resetTypeForm() {
    setTypeFormOpen(false);
    setTypeEditingId(null);
    setTName("");
    setTCategory(CATEGORIES[0] || "Other");
    setTRecurrence("Monthly");
    setTDay("");
    setTOffset(1);
    setTBuffer(3);
    setTEstH("");
    setTEstM("");
    setTypeError("");
  }

  function startNewType() {
    resetTypeForm();
    setTypeFormOpen(true);
  }

  function editType(t: TaskType) {
    setTypeFormOpen(true);
    setTypeEditingId(t.id);
    setTName(t.name);
    setTCategory(t.category || "Other");
    setTRecurrence(t.default_recurrence || "None");
    setTDay(t.statutory_day ? String(t.statutory_day) : "");
    setTOffset(t.statutory_month_offset ?? 0);
    setTBuffer(t.internal_buffer_days ?? 3);
    const [h, m] = splitMinutes(t.default_estimate_minutes);
    setTEstH(h);
    setTEstM(m);
    setTypeError("");
  }

  async function saveType(e: React.FormEvent) {
    e.preventDefault();
    if (typeSaving) return;
    setTypeError("");
    const day = tDay ? Number(tDay) : null;
    if (!tName.trim()) return setTypeError("Task name is required.");
    if (day !== null && !(day >= 1 && day <= 31)) return setTypeError("Statutory day must be between 1 and 31.");

    const payload = {
      name: tName.trim(),
      category: tCategory,
      default_recurrence: tRecurrence,
      statutory_day: day,
      statutory_month_offset: tOffset,
      internal_buffer_days: tBuffer,
      default_estimate_minutes: joinMinutes(tEstH, tEstM),
    };

    setTypeSaving(true);
    const { error } = typeEditingId
      ? await supabase.from("task_types").update(payload).eq("id", typeEditingId)
      : await supabase.from("task_types").insert([payload]);
    setTypeSaving(false);

    if (error) {
      setTypeError(error.code === "23505" ? `"${payload.name}" is already in the list.` : error.message);
      return;
    }
    logAuditEvent(typeEditingId ? "UPDATE_TASK_TYPE" : "CREATE_TASK_TYPE", "TASK_TYPES", typeEditingId || undefined, { name: payload.name });
    showToast("success", typeEditingId ? `"${payload.name}" updated.` : `"${payload.name}" added to the task list.`);
    const wasEditing = !!typeEditingId;
    resetTypeForm();
    await loadTaskTypes();
    if (wasEditing) loadData(false);
  }

  async function toggleTypeActive(t: TaskType) {
    const { error } = await supabase.from("task_types").update({ is_active: !t.is_active }).eq("id", t.id);
    if (error) return showToast("error", error.message);
    logAuditEvent(t.is_active ? "ARCHIVE_TASK_TYPE" : "RESTORE_TASK_TYPE", "TASK_TYPES", t.id, { name: t.name });
    loadTaskTypes();
  }

  async function confirmMergeTypes() {
    if (!mergeFrom || !mergeInto) return;
    setActionBusy(true);
    const { data, error } = await supabase.rpc("merge_task_types", { p_from: mergeFrom.id, p_into: mergeInto });
    setActionBusy(false);
    if (error) return showToast("error", error.message);
    logAuditEvent("MERGE_TASK_TYPES", "TASK_TYPES", mergeInto, { from: mergeFrom.name, into: typeById[mergeInto]?.name, tasks_moved: data });
    showToast("success", `"${mergeFrom.name}" merged into "${typeById[mergeInto]?.name}". ${data ?? 0} open task(s) updated.`);
    setMergeFrom(null);
    setMergeInto("");
    loadData(false);
  }

  const visibleTypes = taskTypes.filter(
    (t) => (showInactiveTypes || t.is_active) && (!typeSearch || `${t.name} ${t.category}`.toLowerCase().includes(typeSearch.toLowerCase()))
  );

  /* ---------------- Render helpers ---------------- */

  function ClientCell({ t }: { t: TaskRow }) {
    const c = clientById[t.client_id];
    const org = c?.organization_name || t.organisation;
    if (!c && !org) return <span className="text-text-muted">Internal</span>;
    return (
      <>
        <p className="font-medium text-text-main">{org || c?.name}</p>
        {org && c?.name && org !== c.name && <p className="text-[10px] text-text-muted">{c.name}</p>}
      </>
    );
  }

  function TimeCell({ t }: { t: TaskRow }) {
    const logged = Number(t.time_spent_minutes || 0);
    const est = Number(t.estimated_minutes || 0);
    if (!logged && !est) return <span className="text-text-muted">—</span>;
    const over = est > 0 && logged > est;
    return (
      <span className={over ? "font-semibold text-rose-600" : "text-text-muted"} title={est ? `Logged ${formatMinutes(logged)} of ${formatMinutes(est)} estimated` : undefined}>
        {formatMinutes(logged)}
        {est > 0 && <span className="text-text-muted"> / {formatMinutes(est)}</span>}
      </span>
    );
  }

  function TaskCard({ t }: { t: TaskRow }) {
    const done = t.stage === "Approved";
    const internal = dueInfo(t.due_date, done);
    const statutory = dueInfo(t.official_due_date, done);
    const needsAction = t.assigned_to === me && ["Assigned", "Changes Required"].includes(t.stage);
    const phone = clientById[t.client_id]?.phone;
    return (
      <div
        className={`rounded-lg border bg-surface shadow-sm transition hover:border-navy/30 hover:shadow-md ${
          needsAction ? "border-amber-300" : "border-border"
        }`}
      >
        <button type="button" onClick={() => openModal(t)} className="w-full p-3 text-left">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold leading-snug text-navy">
              {t.title}
              {t.period && <span className="ml-1 font-normal text-text-muted">· {t.period}</span>}
            </p>
            <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${PRIORITY_DOTS[t.priority || "Medium"]}`} title={`${t.priority || "Medium"} priority`} />
          </div>
          <p className="mt-1 truncate text-[11px] text-text-muted">{clientTextOf(t)}</p>
          <div className="mt-2 space-y-0.5 text-[10px]">
            <p className={`font-semibold ${internal.cls}`}>
              Int: {t.due_date ? formatDate(t.due_date) : "—"}
              {internal.label && ` · ${internal.label}`}
            </p>
            <p className={t.official_due_date ? `font-semibold ${statutory.cls === "text-text-muted" ? "text-text-main" : statutory.cls}` : "text-text-muted"}>
              Stat: {t.official_due_date ? formatDate(t.official_due_date) : "—"}
              {t.official_due_date && statutory.label && ` · ${statutory.label}`}
            </p>
            {(t.estimated_minutes || t.time_spent_minutes) && (
              <p>
                <Timer className="mr-0.5 inline h-3 w-3 text-text-muted" />
                <TimeCell t={t} />
              </p>
            )}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            {t.recurrence && t.recurrence !== "None" ? (
              <span className="flex items-center gap-1 text-[10px] text-text-muted">
                <RefreshCw className="h-3 w-3" /> {t.recurrence}
              </span>
            ) : (
              <span />
            )}
            {t.assigned_to && (
              <PersonAvatar id={t.assigned_to} name={nameOf(t.assigned_to)} size="xs" />
            )}
          </div>
        </button>
        {phone && <ClientContact phone={phone} className="-mt-1 px-1.5 pb-1.5" />}
      </div>
    );
  }

  const isLegacyTitle = !!editingTask && !taskTypeId && !!title;
  const legacyLabel = `${title} (not in the task list)`;

  const typeOptions: ComboOption[] = useMemo(() => {
    const q = typeQuery.trim().toLowerCase();
    const options = typeGroups
      .flatMap(([, list]) => list)
      .filter((t) => !q || `${t.name} ${t.category}`.toLowerCase().includes(q))
      .map((t) => ({
        id: t.id,
        label: t.is_active ? t.name : `${t.name} (archived)`,
        detail: [t.category || "Other", recurrenceLabel(t.default_recurrence), t.statutory_day ? ruleText(t) : null].filter(Boolean).join(" · "),
      }));
    return isLegacyTitle && !q ? [{ id: "__legacy", label: legacyLabel }, ...options] : options;
  }, [typeGroups, typeQuery, isLegacyTitle, legacyLabel]);

  /* ---------------- Render ---------------- */

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="hero-card flex flex-col items-start justify-between gap-4 rounded-xl border border-border bg-surface p-4 shadow-sm sm:p-5 xl:flex-row xl:items-center">
        <div className="min-w-0 xl:flex-1">
          <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight text-text-main">
            <CheckSquare className="h-5 w-5 text-navy" /> Tasks & compliance
          </h2>
          <p className="mt-1 hidden text-xs text-text-muted sm:block">Internal and statutory deadlines, maker-checker review, work queues and recurring compliance in one place.</p>
        </div>
        <div data-tour="tasks-toolbar" className="flex w-full flex-wrap items-center gap-2 xl:w-auto xl:shrink-0 xl:justify-end">
          <div data-tour="tasks-views" className="flex rounded-lg border border-border bg-surface-alt p-0.5 text-xs font-semibold">
            {(
              [
                { key: "list", label: "List", icon: List },
                { key: "board", label: "Board", icon: LayoutGrid },
                { key: "queue", label: "Queue", icon: ListOrdered },
              ] as const
            ).map((v) => {
              const Icon = v.icon;
              return (
                <button
                  key={v.key}
                  type="button"
                  onClick={() => setView(v.key)}
                  className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 transition ${view === v.key ? "bg-surface text-navy shadow-sm" : "text-text-muted"}`}
                >
                  <Icon className="h-3.5 w-3.5" /> {v.label}
                </button>
              );
            })}
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                resetTypeForm();
                setTypesOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold transition hover:bg-surface-alt"
            >
              <ListChecks className="h-4 w-4 text-navy" /> Task list
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={() => setCategoriesOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold transition hover:bg-surface-alt"
            >
              <Tags className="h-4 w-4 text-navy" /> Categories
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={() => setComplianceOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-xs font-semibold text-accent transition hover:brightness-95"
            >
              <Sparkles className="h-4 w-4" /> Compliance setup
            </button>
          )}
          {isAdmin && <ReminderSettingsButton />}
          {isAdmin && (
            <button
              type="button"
              data-tour="tasks-new"
              onClick={() => openModal()}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-navy px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-navy-light lg:flex-none"
            >
              <Plus className="h-4 w-4" /> Add task
            </button>
          )}
        </div>
      </div>

      {/* Transfer requests waiting for me */}
      <TransferRequestsBanner
        me={me}
        isAdmin={isAdmin}
        team={team}
        refreshKey={transferKey}
        onOpenTask={(id) => {
          const t = tasks.find((x) => x.id === id);
          if (t) openModal(t);
        }}
      />

      {/* KPI cards */}
      <div aria-busy={loading} data-tour="tasks-kpis" className="kpi-grid grid grid-cols-2 gap-4 xl:grid-cols-4">
        <div className="rounded-xl border border-border bg-surface p-4 shadow-sm">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">Open tasks</p>
              <p className="mt-1.5 text-2xl font-semibold tracking-tight text-navy">{stats.open}</p>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-navy/10 text-navy">
              <CheckSquare className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-2 text-[11px] text-text-muted">
            {stats.myActions > 0 ? <span className="font-semibold text-amber-700">{stats.myActions} need your action</span> : "In the current view"}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setFilterDue(filterDue === "overdue" ? "" : "overdue")}
          className={`rounded-xl border bg-surface p-4 text-left shadow-sm transition hover:shadow-md ${filterDue === "overdue" ? "border-rose-300" : "border-border"}`}
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">Overdue (internal)</p>
              <p className={`mt-1.5 text-2xl font-semibold tracking-tight ${stats.overdue ? "text-rose-600" : "text-emerald-700"}`}>{stats.overdue}</p>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
              <AlertCircle className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-2 text-[11px] text-text-muted">Click to filter</p>
        </button>

        <button
          type="button"
          onClick={() => setFilterDue(filterDue === "statutory" ? "" : "statutory")}
          className={`rounded-xl border bg-surface p-4 text-left shadow-sm transition hover:shadow-md ${filterDue === "statutory" ? "border-amber-300" : "border-border"}`}
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">Statutory · 7 Days</p>
              <p className={`mt-1.5 text-2xl font-semibold tracking-tight ${stats.statutoryWeek ? "text-amber-700" : "text-text-main"}`}>{stats.statutoryWeek}</p>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
              <CalendarClock className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-2 text-[11px] text-text-muted">
            {stats.statutoryBreached ? <span className="font-semibold text-rose-600">{stats.statutoryBreached} statutory deadline(s) breached</span> : "No breaches"}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setScope("review")}
          className="rounded-xl border border-border bg-surface p-4 text-left shadow-sm transition hover:border-navy/30 hover:shadow-md"
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">Awaiting review</p>
              <p className="mt-1.5 text-2xl font-semibold tracking-tight text-violet-700">{stats.awaitingReview}</p>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-violet-50 text-violet-600">
              <ShieldCheck className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-2 text-[11px] text-text-muted">{isAdmin || isReviewerUser ? "Click to open your review queue" : "Your submissions"}</p>
        </button>
      </div>

      {/* Toolbar + content */}
      <div className="rounded-xl border border-border bg-surface shadow-sm">
        {view !== "queue" && (
          <div className="flex flex-col gap-3 border-b border-border p-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
              <div data-tour="tasks-scope" className="flex rounded-lg border border-border bg-surface-alt p-0.5 text-xs font-semibold">
                {(
                  [
                    { key: "mine", label: "My work" },
                    { key: "review", label: "Review queue" },
                    { key: "all", label: isAdmin ? "All tasks" : "All mine" },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setScope(s.key)}
                    className={`rounded-md px-3 py-1.5 transition ${scope === s.key ? "bg-surface text-navy shadow-sm" : "text-text-muted hover:text-text-main"}`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <div className="relative w-full lg:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
                <input
                  type="text"
                  placeholder="Search task, period, organisation, client..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface py-2 pl-9 pr-3 text-xs shadow-sm outline-none transition focus:border-navy focus:ring-2 focus:ring-navy/15"
                />
              </div>
              <span className="text-[11px] text-text-muted lg:ml-auto">
                {loading ? "Loading…" : `Showing ${filteredTasks.length} of ${scopedTasks.length}`}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {view === "list" && (
                <select value={filterStage} onChange={(e) => setFilterStage(e.target.value)} className="rounded-lg border border-border bg-surface px-2.5 py-2 text-xs shadow-sm outline-none focus:border-navy">
                  <option value="">All stages</option>
                  {STAGES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              )}
              <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} className="rounded-lg border border-border bg-surface px-2.5 py-2 text-xs shadow-sm outline-none focus:border-navy">
                <option value="">All categories</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <ClientPicker clients={clients} value={filterClient} onChange={setFilterClient} noneLabel="All clients" includeInactive compact className="w-[220px]" />
              {isAdmin && (
                <select value={filterStaff} onChange={(e) => setFilterStaff(e.target.value)} className="rounded-lg border border-border bg-surface px-2.5 py-2 text-xs shadow-sm outline-none focus:border-navy">
                  <option value="">All staff</option>
                  <option value="__none">Unassigned</option>
                  {activeTeam.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              )}
              <select value={filterRecurring} onChange={(e) => setFilterRecurring(e.target.value)} className="rounded-lg border border-border bg-surface px-2.5 py-2 text-xs shadow-sm outline-none focus:border-navy">
                <option value="">One-time & recurring</option>
                <option value="recurring">Recurring only</option>
                <option value="onetime">One-time only</option>
              </select>
              {hasFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-semibold text-text-muted transition hover:bg-surface-alt hover:text-text-main"
                >
                  <X className="h-3.5 w-3.5" /> Clear filters
                </button>
              )}
            </div>
            {me && (
              <div className="mt-2">
                <SavedViews userId={me} current={currentFilters} onApply={applySavedView} />
              </div>
            )}
            {!showAllCompleted && (
              <p className="mt-2 text-[11px] text-text-muted">
                Completed tasks from the last {COMPLETED_WINDOW_DAYS} days are shown.{" "}
                <button type="button" onClick={showAllCompletedTasks} className="font-semibold text-navy hover:underline">
                  Show all completed tasks
                </button>
              </p>
            )}
          </div>
        )}

        {/* Keyed by view, so switching list / board / queue fades the new view in */}
        <div key={view} className="animate-content-in">
        {view === "queue" ? (
          /* ---------- Queue view ---------- */
          <div className="p-4">
            {loading ? <ListSkeleton label="Loading work queue" /> : <WorkQueue
              tasks={tasks}
              team={team}
              me={me}
              isAdmin={isAdmin}
              clientText={(t) => clientTextOf(t as TaskRow)}
              clientPhone={(t) => clientById[t.client_id]?.phone}
              onOpen={(t) => openModal(t as TaskRow)}
              onChanged={() => loadData(false)}
              showToast={showToast}
            />}
          </div>
        ) : view === "board" ? (
          /* ---------- Board view ---------- */
          <div className="overflow-x-auto p-4">
            <div className="grid min-w-[1000px] grid-cols-5 gap-3">
              {STAGES.map((s) => {
                const col = filteredTasks.filter((t) => t.stage === s);
                const shown = s === "Approved" ? [...col].sort((a, b) => String(b.due_date).localeCompare(String(a.due_date))).slice(0, 20) : col;
                return (
                  <div key={s} className="flex flex-col rounded-lg bg-surface-alt p-2">
                    <div className="mb-2 flex items-center justify-between px-1">
                      <span className="flex items-center gap-1.5 text-[11px] font-semibold text-text-main">
                        <span className={`h-2 w-2 rounded-full ${STAGE_DOTS[s]}`} /> {s}
                      </span>
                      <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] font-semibold text-text-muted">{loading ? "…" : col.length}</span>
                    </div>
                    <div className="max-h-[65vh] space-y-2 overflow-y-auto">
                      {loading ? <div className="skeleton h-28" /> : shown.length === 0 ? <p className="px-1 py-4 text-center text-[11px] text-text-muted">No tasks</p> : shown.map((t) => <TaskCard key={t.id} t={t} />)}
                      {s === "Approved" && col.length > 20 && <p className="px-1 text-center text-[10px] text-text-muted">Showing latest 20</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : !loading && filteredTasks.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-10 text-center">
            <EmptyArt />
            <p className="text-xs text-text-muted">{hasFilters ? "No tasks match these filters." : "No tasks in this view."}</p>
          </div>
        ) : (
          /* ---------- List view: cards on phones, a table from tablet width up ---------- */
          <>
          {loading ? <PendingCards label="Loading tasks" /> : (
          <ul className="list-in divide-y divide-border md:hidden">
            {filteredTasks.slice(0, rowLimit).map((t) => {
              const done = t.stage === "Approved";
              const internal = dueInfo(t.due_date, done);
              const statutory = dueInfo(t.official_due_date, done);
              const needsAction = t.assigned_to === me && ["Assigned", "Changes Required"].includes(t.stage);
              const needsReview = t.reviewer_id === me && t.stage === "Submitted for Review";
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => openModal(t)}
                    className={`block w-full px-4 py-3 text-left text-xs transition hover:bg-surface-alt ${needsAction || needsReview ? "bg-amber-50/40" : ""} ${done ? "opacity-70" : ""}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${PRIORITY_DOTS[t.priority || "Medium"]}`} />
                        <span className="truncate font-semibold text-navy">{t.title}</span>
                        {t.period && <span className="shrink-0 rounded bg-surface-alt px-1.5 py-0.5 text-[10px] font-semibold text-text-muted">{t.period}</span>}
                      </div>
                      <span className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${STAGE_STYLES[t.stage] || STAGE_STYLES.Assigned}`}>
                        {t.stage}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-text-main">{clientById[t.client_id]?.organization_name || t.organisation || clientById[t.client_id]?.name || "Internal"}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-text-muted">
                      <span className={internal.cls === "text-rose-600" ? "font-semibold text-rose-600" : ""}>
                        Due {t.due_date ? formatDate(t.due_date) : "—"}
                        {internal.label && ` (${internal.label})`}
                      </span>
                      {t.official_due_date && (
                        <span className={statutory.cls === "text-rose-600" ? "font-semibold text-rose-600" : ""}>Statutory {formatDate(t.official_due_date)}</span>
                      )}
                      <span>{nameOf(t.assigned_to) || "Unassigned"}</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
          )}
          <div className="md:hidden"><ShowMore total={filteredTasks.length} shown={rowLimit} onMore={() => setRowLimit((n) => n + ROW_PAGE)} /></div>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-xs">
              <thead>
                <tr>
                  {canBulk && (
                    <th className="w-8">
                      <input
                        type="checkbox"
                        aria-label="Select all open tasks shown"
                        className="h-4 w-4 accent-[var(--color-accent)]"
                        checked={selected.size > 0 && filteredTasks.filter((t) => t.stage !== "Approved").every((t) => selected.has(t.id))}
                        onChange={(e) =>
                          setSelected(e.target.checked ? new Set(filteredTasks.filter((t) => t.stage !== "Approved").map((t) => t.id)) : new Set())
                        }
                      />
                    </th>
                  )}
                  <th>Deadlines (int / statutory)</th>
                  <th>Task</th>
                  <th>Category</th>
                  <th>Organisation / client</th>
                  <th>Assignee</th>
                  <th>Reviewer</th>
                  <th className="text-right">Time / est.</th>
                  <th>Stage</th>
                </tr>
              </thead>
              {loading ? <PendingRows label="Loading tasks" columns={canBulk ? 9 : 8} /> : (
              <tbody>
                {filteredTasks.slice(0, rowLimit).map((t) => {
                  const done = t.stage === "Approved";
                  const internal = dueInfo(t.due_date, done);
                  const statutory = dueInfo(t.official_due_date, done);
                  const needsAction = t.assigned_to === me && ["Assigned", "Changes Required"].includes(t.stage);
                  const needsReview = t.reviewer_id === me && t.stage === "Submitted for Review";
                  return (
                    <tr
                      key={t.id}
                      className={`cursor-pointer transition hover:bg-surface-alt ${needsAction || needsReview ? "bg-amber-50/40" : ""} ${done ? "opacity-70" : ""}`}
                      onClick={() => openModal(t)}
                    >
                      {canBulk && (
                        <td onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${t.title}`}
                            className="h-4 w-4 accent-[var(--color-accent)]"
                            checked={selected.has(t.id)}
                            onChange={() => toggleSelected(t.id)}
                          />
                        </td>
                      )}
                      <td className="whitespace-nowrap">
                        <p className={`font-medium ${internal.cls === "text-rose-600" ? "font-semibold text-rose-600" : "text-text-main"}`}>
                          Int: {t.due_date ? formatDate(t.due_date) : "—"}
                          {internal.label && <span className={`ml-1 text-[10px] ${internal.cls}`}>({internal.label})</span>}
                        </p>
                        <p className={`mt-0.5 text-[10px] ${t.official_due_date ? "text-text-main" : "text-text-muted"}`}>
                          Stat: {t.official_due_date ? formatDate(t.official_due_date) : "—"}
                          {t.official_due_date && statutory.label && <span className={`ml-1 font-semibold ${statutory.cls}`}>({statutory.label})</span>}
                        </p>
                      </td>
                      <td>
                        <div className="flex min-w-[13rem] items-center gap-1.5">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${PRIORITY_DOTS[t.priority || "Medium"]}`} title={`${t.priority || "Medium"} priority`} />
                          <span className="font-semibold text-navy">{t.title}</span>
                          {t.period && <span className="rounded bg-surface-alt px-1.5 py-0.5 text-[10px] font-semibold text-text-muted">{t.period}</span>}
                          {t.recurrence && t.recurrence !== "None" && <RefreshCw className="h-3 w-3 shrink-0 text-text-muted" />}
                          {(needsAction || needsReview) && (
                            <span className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-amber-500" title={needsReview ? "Awaiting your review" : "Action required"} />
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap">
                        <CategoryBadge name={t.category} colorOf={colorOf} />
                      </td>
                      <td>
                        <ClientCell t={t} />
                      </td>
                      <td className="whitespace-nowrap">{nameOf(t.assigned_to) || <span className="font-semibold text-rose-500">Unassigned</span>}</td>
                      <td className="whitespace-nowrap">{nameOf(t.reviewer_id) || <span className="text-text-muted">—</span>}</td>
                      <td className="whitespace-nowrap text-right">
                        <TimeCell t={t} />
                      </td>
                      <td>
                        <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${STAGE_STYLES[t.stage] || STAGE_STYLES.Assigned}`}>
                          {t.stage}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              )}
            </table>
            <ShowMore total={filteredTasks.length} shown={rowLimit} onMore={() => setRowLimit((n) => n + ROW_PAGE)} />
          </div>
          </>
        )}
        </div>
      </div>

      {/* ================= Task Modal ================= */}
      {isModalOpen && (
        <Modal
          title={editingTask ? titleOf(editingTask) : "Add task"}
          subtitle={
            editingTask
              ? `${clientTextOf(editingTask)} · ${editingTask.category || "Other"}`
              : "Choose a task from the list. Deadlines and the estimate fill in automatically where set."
          }
          onClose={closeModal}
          maxWidth="max-w-6xl"
          headerExtra={
            editingTask ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${STAGE_STYLES[editingTask.stage] || STAGE_STYLES.Assigned}`}>
                  {editingTask.stage}
                </span>
                <ClientContact phone={clientById[editingTask.client_id]?.phone} />
                {!canEditCoreDetails && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-text-muted">
                    <Lock className="h-3 w-3" /> Details are managed by the reviewer
                  </span>
                )}
              </div>
            ) : null
          }
          footer={
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap gap-2">
                {editingTask && isAdmin && (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </button>
                )}
                {editingTask && editingTask.stage !== "Approved" && editingTask.assigned_to && canManageThis && (
                  <button
                    type="button"
                    onClick={() => setTransferMode("direct")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-navy transition hover:bg-surface-alt"
                  >
                    <ArrowRightLeft className="h-3.5 w-3.5" /> Transfer
                  </button>
                )}
                {editingTask && editingTask.stage !== "Approved" && isTaskAssignee && !canManageThis && (
                  <button
                    type="button"
                    onClick={() => setTransferMode("request")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-navy transition hover:bg-surface-alt"
                  >
                    <ArrowRightLeft className="h-3.5 w-3.5" /> Request transfer
                  </button>
                )}
                {editingTask && isTaskAssignee && ["Assigned", "Changes Required"].includes(editingTask.stage) && (
                  <button
                    type="button"
                    onClick={() => saveTask("In Progress")}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 transition hover:bg-blue-100 disabled:opacity-60"
                  >
                    <Play className="h-3.5 w-3.5" /> Start work
                  </button>
                )}
                {editingTask && isTaskAssignee && ["Assigned", "In Progress", "Changes Required"].includes(editingTask.stage) && (
                  <button
                    type="button"
                    onClick={() => saveTask("Submitted for Review")}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-violet-700 disabled:opacity-60"
                  >
                    <Send className="h-3.5 w-3.5" /> Submit for review
                  </button>
                )}
                {editingTask && canReview && editingTask.stage === "Submitted for Review" && (
                  <>
                    <button
                      type="button"
                      onClick={() => saveTask("Changes Required")}
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-700 transition hover:bg-amber-100 disabled:opacity-60"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Request changes
                    </button>
                    <button
                      type="button"
                      onClick={() => saveTask("Approved")}
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                    </button>
                  </>
                )}
              </div>
              <div className="flex gap-2 sm:ml-auto">
                <button type="button" onClick={closeModal} className="flex-1 rounded-lg border border-border px-4 py-2 text-xs font-semibold transition hover:bg-surface-alt sm:flex-none">
                  Cancel
                </button>
                <button
                  type="submit"
                  form="task-form"
                  disabled={saving}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-navy px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-navy-light disabled:opacity-60 sm:flex-none"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {editingTask ? "Save" : "Create task"}
                </button>
              </div>
            </div>
          }
        >
          <div className={`grid grid-cols-1 gap-8 ${editingTask ? "lg:grid-cols-3" : ""}`}>
            {/* LEFT COLUMN: Form */}
            <div className={`space-y-4 ${editingTask ? "lg:col-span-2" : ""}`}>
              {formError && (
                <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/20 bg-danger/10 p-3 text-xs font-medium text-danger">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <form id="task-form" onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Task *</span>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            resetTypeForm();
                            setTypesOpen(true);
                          }}
                          className="text-[11px] font-semibold text-navy hover:underline"
                        >
                          Manage task list
                        </button>
                      )}
                    </div>
                    <Combobox
                      value={taskTypeId || (isLegacyTitle ? "__legacy" : "")}
                      onChange={handleTypeChange}
                      selectedLabel={taskTypeId ? typeById[taskTypeId]?.name || "" : isLegacyTitle ? legacyLabel : ""}
                      options={typeOptions}
                      onQueryChange={setTypeQuery}
                      disabled={!canEditCoreDetails}
                      emptyLabel="— Choose a task —"
                      searchPlaceholder="Type task name or category, e.g. 3B or TDS"
                      noMatchText={(q) => `No task in the list matches "${q}".`}
                    />
                    {taskTypeId && typeById[taskTypeId]?.statutory_day ? (
                      <p className="mt-1 text-[10px] text-text-muted">
                        Statutory rule: {ruleText(typeById[taskTypeId])} · internal deadline {typeById[taskTypeId].internal_buffer_days} day(s) earlier
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <label className={labelClass}>Period</label>
                    <input disabled={!canEditCoreDetails} list="period-options" value={period} onChange={(e) => handlePeriodChange(e.target.value)} className={inputClass} placeholder="e.g. Sep 2026" maxLength={40} />
                    <datalist id="period-options">
                      {periodOptions.map((p) => (
                        <option key={p} value={p} />
                      ))}
                    </datalist>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className={labelClass}>Client</label>
                    <ClientPicker clients={clients as any} value={clientId} onChange={handleClientChange} disabled={!canEditCoreDetails} noneLabel="Internal / No client" />
                  </div>
                  <div>
                    <label className={labelClass}>Organisation</label>
                    <input disabled={!canEditCoreDetails} type="text" placeholder="e.g. Acme Corp" value={organisation} onChange={(e) => setOrganisation(e.target.value)} className={inputClass} />
                  </div>

                  <div>
                    <label className={labelClass}>Category</label>
                    <select disabled={!canEditCoreDetails} value={category} onChange={(e) => setCategory(e.target.value)} className={inputClass}>
                      {(CATEGORIES.includes(category) ? CATEGORIES : [category, ...CATEGORIES]).map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Recurrence</label>
                    <select disabled={!canEditCoreDetails} value={recurrence} onChange={(e) => setRecurrence(e.target.value)} className={inputClass}>
                      {RECURRENCES.map((r) => (
                        <option key={r} value={r}>{r === "None" ? "None (one-time task)" : r}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className={`${labelClass} text-amber-700`}>Internal Team Deadline *</label>
                    <input
                      disabled={!canEditCoreDetails}
                      required
                      type="date"
                      value={dueDate}
                      max={officialDueDate || undefined}
                      onChange={(e) => setDueDate(e.target.value)}
                      className={`${inputClass} border-amber-300`}
                    />
                  </div>
                  <div>
                    <label className={`${labelClass} text-rose-700`}>Statutory deadline</label>
                    <input
                      disabled={!canEditCoreDetails}
                      type="date"
                      value={officialDueDate}
                      min={dueDate || undefined}
                      onChange={(e) => setOfficialDueDate(e.target.value)}
                      className={`${inputClass} border-rose-300`}
                    />
                  </div>

                  <div>
                    <label className={`${labelClass} text-navy`}>Workflow Stage *</label>
                    <select value={stage} onChange={(e) => setStage(e.target.value as TaskStage)} className={`${inputClass} border-navy/30 bg-navy/5 font-semibold text-navy`}>
                      {availableStages.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className={labelClass}>Priority</label>
                      <select disabled={!canEditCoreDetails} value={priority} onChange={(e) => setPriority(e.target.value)} className={inputClass}>
                        {PRIORITIES.map((p) => (
                          <option key={p}>{p}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelClass}>Estimate</label>
                      <div className="flex gap-1">
                        <input disabled={!canEditCoreDetails} type="number" min={0} max={999} placeholder="h" value={estHours} onChange={(e) => setEstHours(e.target.value)} className={`${inputClass} px-2`} aria-label="Estimated hours" />
                        <input disabled={!canEditCoreDetails} type="number" min={0} max={59} step={5} placeholder="m" value={estMinutes} onChange={(e) => setEstMinutes(e.target.value)} className={`${inputClass} px-2`} aria-label="Estimated minutes" />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className={labelClass}>Assign execution to</label>
                    <select disabled={!canEditCoreDetails} value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} className={inputClass}>
                      <option value="">— Unassigned —</option>
                      {team
                        .filter((t) => t.is_active !== false || String(t.id) === String(assignedTo))
                        .map((t) => (
                          <option key={t.id} value={t.id}>{t.name}</option>
                        ))}
                    </select>
                    {isAdmin && canEditCoreDetails && assignedTo && <CapacityHint userId={assignedTo} />}
                  </div>
                  <div>
                    <label className={`${labelClass} flex items-center justify-between`}>
                      Assign reviewer (checker) {!planHasReview && <LockedHint feature="maker_checker" />}
                    </label>
                    <select disabled={!canEditCoreDetails || !planHasReview} value={reviewerId} onChange={(e) => setReviewerId(e.target.value)} className={inputClass}>
                      <option value="">— No Reviewer —</option>
                      {reviewers
                        .filter((t) => String(t.id) !== String(assignedTo) || String(t.id) === String(reviewerId))
                        .map((t) => (
                          <option key={t.id} value={t.id}>{t.name}</option>
                        ))}
                    </select>
                  </div>
                </div>

                {editingTask?.assigned_by && (
                  <p className="text-[10px] text-text-muted">
                    Assigned by {nameOf(editingTask.assigned_by) || "—"}
                    {editingTask.assigned_at ? ` on ${formatDateTime(editingTask.assigned_at)}` : ""}
                  </p>
                )}

                {recurrence !== "None" && (
                  <div className="flex items-center gap-2 rounded-lg border border-navy/20 bg-navy/5 p-2.5 text-xs text-navy">
                    <RefreshCw className="h-4 w-4 shrink-0" />
                    {recurrence === "Daily"
                      ? `When this task is approved, the next one is created for the firm's next working day${period ? ", with the date as its period" : ""}.`
                      : `When this task is approved, the next ${recurrence.toLowerCase()} occurrence is created automatically with both deadlines${period ? " and the period" : ""} moved forward.`}
                  </div>
                )}

                <div>
                  <label className={labelClass}>Execution notes</label>
                  <TemplateChips
                    templates={feedbackTemplates}
                    box="notes"
                    taskTypeId={taskTypeId}
                    value={notes}
                    onChange={setNotes}
                    onManage={isAdmin ? () => setTemplatesOpen(true) : undefined}
                  />
                  <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} placeholder="Work done, documents pending, ARN / acknowledgement numbers..." />
                </div>

                <div className="rounded-lg border border-border bg-surface-alt p-3">
                  <label className={`${labelClass} text-navy`}>Reviewer feedback / required changes</label>
                  {canReview && (
                    <TemplateChips
                      templates={feedbackTemplates}
                      box="feedback"
                      taskTypeId={taskTypeId}
                      value={reviewComments}
                      onChange={setReviewComments}
                      onManage={isAdmin ? () => setTemplatesOpen(true) : undefined}
                    />
                  )}
                  <textarea
                    rows={2}
                    value={reviewComments}
                    onChange={(e) => setReviewComments(e.target.value)}
                    disabled={!canReview}
                    className={inputClass}
                    placeholder={canReview ? "Required before sending the task back for changes..." : "Only the reviewer can write feedback."}
                  />
                </div>

                {(!editingTask || canReview) && clientById[clientId]?.email && (
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-text-main">
                    <input type="checkbox" checked={notifyClient} onChange={(e) => setNotifyClient(e.target.checked)} className="h-4 w-4 accent-navy" />
                    Email the client {editingTask ? "when this task is approved" : "that work has started"} ({clientById[clientId]?.email})
                  </label>
                )}
              </form>

              {/* Documents and steps */}
              {editingTask && (
                <div className="border-t border-border pt-4">
                  <TaskChecklist taskId={editingTask.id} readOnly={editingTask.stage === "Approved"} />
                </div>
              )}

              {/* Transfers */}
              {editingTask && (
                <TransferHistory
                  key={`${editingTask.id}-${transferKey}`}
                  taskId={editingTask.id}
                  team={team}
                  me={me}
                  canManage={canManageThis}
                  reviewerId={editingTask.reviewer_id}
                  onChanged={(closeTask) => {
                    setTransferKey((k) => k + 1);
                    if (closeTask) {
                      showToast("success", "Transfer approved. The new assignee has been notified.");
                      setIsModalOpen(false);
                      setEditingTask(null);
                    }
                    loadData(false);
                  }}
                />
              )}

              {/* Discussion */}
              {editingTask && (
                <div className="space-y-2 border-t border-border pt-4">
                  <h4 className="text-xs font-semibold text-text-main">Discussion</h4>
                  <div className="h-80 overflow-hidden rounded-lg border border-border">
                    <ChatConversation
                      taskId={editingTask.id}
                      people={team.map((t) => ({ id: t.id, name: t.name, is_active: t.is_active !== false }))}
                      placeholder="Ask a question or share an update… (@ to mention)"
                    />
                  </div>
                </div>
              )}

              {/* Time log */}
              {editingTask && (
                <div className="space-y-3 border-t border-border pt-4">
                  <div className="flex items-center justify-between">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-text-main">
                      <Timer className="h-4 w-4 text-navy" /> Time logged
                    </h4>
                    <span className={`text-xs font-semibold ${estimateNow && loggedMinutes > estimateNow ? "text-rose-600" : "text-navy"}`}>
                      {formatMinutes(loggedMinutes)}
                      {estimateNow ? ` of ${formatMinutes(estimateNow)} estimated` : " total"}
                    </span>
                  </div>
                  {estimateNow ? (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-alt">
                      <div
                        className={`h-full rounded-full ${loggedMinutes > estimateNow ? "bg-rose-500" : "bg-navy"}`}
                        style={{ width: `${Math.min(100, (loggedMinutes / estimateNow) * 100)}%` }}
                      />
                    </div>
                  ) : null}

                  {(isTaskAssignee || canReview) && (
                    <form onSubmit={addTimeLog} className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-surface-alt p-2.5 sm:grid-cols-12">
                      <input type="number" min="0" max="24" placeholder="Hrs" value={logHours} onChange={(e) => setLogHours(e.target.value)} className={`${inputClass} sm:col-span-2`} />
                      <input type="number" min="0" max="59" placeholder="Min" value={logMinutes} onChange={(e) => setLogMinutes(e.target.value)} className={`${inputClass} sm:col-span-2`} />
                      <input type="date" max={today} value={logDate} onChange={(e) => setLogDate(e.target.value)} className={`${inputClass} col-span-2 sm:col-span-3`} />
                      <input type="text" placeholder="What was done?" value={logDesc} onChange={(e) => setLogDesc(e.target.value)} maxLength={300} className={`${inputClass} col-span-2 sm:col-span-5`} />
                      <label className="col-span-2 flex items-center gap-1.5 text-[11px] text-text-muted sm:col-span-6">
                        <input type="checkbox" checked={logBillable} onChange={(e) => setLogBillable(e.target.checked)} className="accent-navy" /> Billable
                      </label>
                      <button
                        type="submit"
                        disabled={logSaving}
                        className="col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-navy px-3 py-2 text-xs font-semibold text-white transition hover:bg-navy-light disabled:opacity-60 sm:col-span-6"
                      >
                        {logSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Clock className="h-3.5 w-3.5" />} Log Time
                      </button>
                    </form>
                  )}

                  {timeLogs.length === 0 ? (
                    <p className="text-[11px] italic text-text-muted">No time logged yet.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {timeLogs.map((l) => (
                        <div key={l.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-1.5 text-[11px]">
                          <div className="min-w-0">
                            <p className="truncate font-medium text-text-main">{l.description}</p>
                            <p className="text-text-muted">
                              {nameOf(l.user_id) || "—"} · {formatDate(l.log_date)}
                              {l.is_billable === false ? " · non-billable" : ""}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="font-semibold text-navy">{formatMinutes(Number(l.hours) * 60)}</span>
                            {(isAdmin || l.user_id === me) && (
                              <button type="button" onClick={() => deleteTimeLog(l)} className="rounded p-0.5 text-rose-600 hover:bg-rose-50" aria-label="Remove entry">
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* RIGHT COLUMN: Timeline */}
            {editingTask && (
              <div className="border-t border-border pt-6 lg:max-h-[70vh] lg:overflow-y-auto lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
                <div className="sticky top-0 mb-4 flex items-center gap-2 border-b border-border bg-surface pb-2 text-xs font-semibold text-navy">
                  <Activity className="h-4 w-4" /> Task timeline
                </div>

                {loadingTimeline ? (
                  <div className="flex items-center gap-2 text-xs text-text-muted">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading task history...
                  </div>
                ) : taskTimeline.length === 0 ? (
                  <div className="text-xs italic text-text-muted">No history recorded yet.</div>
                ) : (
                  <div className="space-y-4">
                    {taskTimeline.map((log: any) => {
                      const isCreate = log.action === "CREATE_TASK";
                      const m = log.metadata || {};
                      const label = isCreate
                        ? "Task created"
                        : m.transfer_requested
                        ? "Transfer requested"
                        : m.transfer_declined
                        ? "Transfer declined"
                        : m.transfer_withdrawn
                        ? "Transfer request withdrawn"
                        : String(log.action || "").replace(/_/g, " ").toLowerCase();
                      return (
                        <div key={log.id} className="relative border-l-2 border-border pb-1 pl-4">
                          <div className={`absolute -left-[5px] top-1 h-2 w-2 rounded-full ${isCreate ? "bg-emerald-500" : "bg-navy"}`} />
                          <div className="mb-0.5 flex items-start justify-between gap-2">
                            <span className="text-[11px] font-semibold text-text-main">{label}</span>
                            <span className="whitespace-nowrap text-[10px] text-text-muted">{formatDateTime(log.timestamp)}</span>
                          </div>
                          <p className="text-[11px] text-text-muted">
                            by <span className="font-semibold">{m.actor_name || "System"}</span>
                          </p>
                          {m.stage_changed_to && (
                            <span className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold ${STAGE_STYLES[m.stage_changed_to] || ""}`}>
                              → {m.stage_changed_to}
                            </span>
                          )}
                          {m.reassigned_to && <p className="mt-1 text-[10px] text-text-muted">Reassigned to {m.reassigned_to}</p>}
                          {m.transfer_reason && <p className="mt-1 text-[10px] text-text-main">Reason: {m.transfer_reason}</p>}
                          {m.handover && <p className="mt-1 whitespace-pre-wrap rounded bg-blue-50 p-1.5 text-[10px] text-blue-800">Handover: {m.handover}</p>}
                          {m.decision_note && <p className="mt-1 text-[10px] italic text-text-muted">{m.decision_note}</p>}
                          {m.feedback && <p className="mt-1 rounded bg-amber-50 p-1.5 text-[10px] text-amber-800">{m.feedback}</p>}
                          {m.time_logged && (
                            <span className="mt-1 inline-block rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                              Logged {m.time_logged}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* ================= Transfer dialog ================= */}
      {transferMode && editingTask && (
        <TransferDialog
          mode={transferMode}
          task={editingTask}
          team={team}
          onClose={() => setTransferMode(null)}
          onDone={(message) => {
            const wasDirect = transferMode === "direct";
            setTransferMode(null);
            setTransferKey((k) => k + 1);
            showToast("success", message);
            if (wasDirect) {
              setIsModalOpen(false);
              setEditingTask(null);
            }
            loadData(false);
          }}
        />
      )}

      {/* ================= Task List Manager (admin) ================= */}
      {typesOpen && (
        <Modal
          title="Task list"
          subtitle="Staff can only choose task titles from this list. Rules fill in deadlines and estimates automatically."
          onClose={() => !typeSaving && setTypesOpen(false)}
          maxWidth="max-w-5xl"
        >
          <div className="space-y-5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
                <input
                  autoFocus
                  value={typeSearch}
                  onChange={(e) => setTypeSearch(e.target.value)}
                  placeholder="Search by task name or category"
                  className={`${inputClass} py-1.5 pl-8 text-xs`}
                />
              </div>
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-text-muted">
                <input type="checkbox" checked={showInactiveTypes} onChange={(e) => setShowInactiveTypes(e.target.checked)} className="accent-navy" /> Show archived
              </label>
              <span className="ml-auto text-[11px] text-text-muted">
                {typeSearch ? `${visibleTypes.length} found · ` : ""}
                {taskTypes.filter((t) => t.is_active).length} active tasks in the list
              </span>
              {!typeFormOpen && (
                <button
                  type="button"
                  onClick={startNewType}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-navy px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-navy-light"
                >
                  <Plus className="h-3.5 w-3.5" /> Add a task
                </button>
              )}
            </div>

            {typeFormOpen && (
              <form onSubmit={saveType} className="space-y-3 rounded-lg border border-border bg-surface-alt p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-navy">{typeEditingId ? "Edit task" : "Add a task to the list"}</p>
                {typeError && (
                  <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/20 bg-danger/10 p-2.5 font-medium text-danger">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{typeError}</span>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="col-span-2">
                    <label className={labelClass}>Task Name *</label>
                    <input value={tName} onChange={(e) => setTName(e.target.value)} className={inputClass} placeholder="e.g. GSTR-3B Return" maxLength={120} />
                  </div>
                  <div>
                    <label className={labelClass}>Category</label>
                    <select value={tCategory} onChange={(e) => setTCategory(e.target.value)} className={inputClass}>
                      {(CATEGORIES.includes(tCategory) ? CATEGORIES : [tCategory, ...CATEGORIES]).map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Recurrence</label>
                    <select value={tRecurrence} onChange={(e) => setTRecurrence(e.target.value)} className={inputClass}>
                      {RECURRENCES.map((r) => (
                        <option key={r} value={r}>{recurrenceLabel(r)}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Statutory day</label>
                    <input type="number" min={1} max={31} value={tDay} onChange={(e) => setTDay(e.target.value)} className={inputClass} placeholder="None" />
                  </div>
                  <div>
                    <label className={labelClass}>Of which month</label>
                    <select value={tOffset} onChange={(e) => setTOffset(Number(e.target.value))} className={inputClass} disabled={!tDay}>
                      <option value={0}>Same month</option>
                      <option value={1}>Next month</option>
                      <option value={2}>2 months later</option>
                      <option value={3}>3 months later</option>
                      <option value={4}>4 months later</option>
                      <option value={6}>6 months later</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Internal buffer</label>
                    <select value={tBuffer} onChange={(e) => setTBuffer(Number(e.target.value))} className={inputClass} disabled={!tDay}>
                      {[0, 1, 2, 3, 5, 7, 10, 15].map((d) => (
                        <option key={d} value={d}>{d === 0 ? "Same day" : `${d} day${d === 1 ? "" : "s"} before`}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Default estimate</label>
                    <div className="flex gap-1">
                      <input type="number" min={0} max={999} placeholder="h" value={tEstH} onChange={(e) => setTEstH(e.target.value)} className={`${inputClass} px-2`} aria-label="Default estimate hours" />
                      <input type="number" min={0} max={59} step={5} placeholder="m" value={tEstM} onChange={(e) => setTEstM(e.target.value)} className={`${inputClass} px-2`} aria-label="Default estimate minutes" />
                    </div>
                  </div>
                </div>
                <p className="text-[10px] text-text-muted">
                  Example: GSTR-3B for period &quot;Sep 2026&quot;, day 20 of the next month, gives a statutory deadline of 20/10/2026. Leave the day empty for tasks without a fixed date.
                </p>
                <div className="flex gap-2">
                  <button type="submit" disabled={typeSaving} className="inline-flex items-center gap-1.5 rounded-lg bg-navy px-4 py-2 text-xs font-semibold text-white transition hover:bg-navy-light disabled:opacity-60">
                    {typeSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                    {typeEditingId ? "Save changes" : "Add to list"}
                  </button>
                  <button type="button" onClick={resetTypeForm} className="rounded-lg border border-border px-4 py-2 text-xs font-semibold transition hover:bg-surface">
                    Cancel
                  </button>
                </div>
              </form>
            )}

            <div className="max-h-[45vh] overflow-auto rounded-lg border border-border">
              <table className="w-full text-xs">
                <thead>
                  <tr>
                    <th>Task</th>
                    <th>Category</th>
                    <th>Recurrence</th>
                    <th>Statutory rule</th>
                    <th>Estimate</th>
                    <th className="text-right">Tasks</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleTypes.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-text-muted">No tasks match.</td>
                    </tr>
                  ) : (
                    visibleTypes.map((t) => (
                      <tr key={t.id} className={t.is_active ? "" : "opacity-60"}>
                        <td className="font-semibold text-navy">
                          {t.name}
                          {!t.is_active && <span className="ml-1 text-[10px] font-normal text-text-muted">(archived)</span>}
                        </td>
                        <td>
                          <CategoryBadge name={t.category} colorOf={colorOf} />
                        </td>
                        <td>{recurrenceLabel(t.default_recurrence)}</td>
                        <td className="whitespace-nowrap">
                          {ruleText(t)}
                          {t.statutory_day ? <span className="text-text-muted"> · −{t.internal_buffer_days}d internal</span> : null}
                        </td>
                        <td className="whitespace-nowrap">{t.default_estimate_minutes ? formatMinutes(t.default_estimate_minutes) : "—"}</td>
                        <td className="text-right">{taskCountByType[t.id] || 0}</td>
                        <td className="whitespace-nowrap text-right">
                          <div className="inline-flex gap-1">
                            <button type="button" onClick={() => editType(t)} className="rounded-md p-1.5 text-navy transition hover:bg-surface-alt" title="Edit">
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setMergeFrom(t);
                                setMergeInto("");
                              }}
                              className="rounded-md p-1.5 text-violet-600 transition hover:bg-violet-50"
                              title="Merge into another task"
                            >
                              <GitMerge className="h-3.5 w-3.5" />
                            </button>
                            <button type="button" onClick={() => toggleTypeActive(t)} className="rounded-md px-2 py-1 text-[10px] font-semibold text-text-muted transition hover:bg-surface-alt">
                              {t.is_active ? "Archive" : "Restore"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {mergeFrom && (
              <div className="space-y-2 rounded-lg border border-violet-200 bg-violet-50 p-3">
                <p className="font-semibold text-violet-800">
                  Merge &quot;{mergeFrom.name}&quot; into another task. Its open tasks move over and &quot;{mergeFrom.name}&quot; is archived.
                </p>
                <div className="flex flex-wrap gap-2">
                  <select value={mergeInto} onChange={(e) => setMergeInto(e.target.value)} className={`${inputClass} max-w-sm`}>
                    <option value="">— Choose the task to keep —</option>
                    {taskTypes
                      .filter((t) => t.is_active && t.id !== mergeFrom.id)
                      .map((t) => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={confirmMergeTypes}
                    disabled={!mergeInto || actionBusy}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-violet-700 disabled:opacity-60"
                  >
                    {actionBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Merge
                  </button>
                  <button type="button" onClick={() => setMergeFrom(null)} className="rounded-lg border border-border bg-surface px-3 py-2 text-xs font-semibold">
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {categoriesOpen && (
        <TaskCategoriesManager
          categories={categoryRows}
          usageTasks={tasks.map((t) => ({ category: t.category }))}
          onClose={() => setCategoriesOpen(false)}
          onChanged={() => {
            reloadCategories();
            loadData(false);
          }}
        />
      )}

      {canBulk && selected.size > 0 && view === "list" && (
        <BulkTaskBar
          ids={[...selected]}
          team={team}
          canDelete={isAdmin}
          onClear={() => setSelected(new Set())}
          onDone={() => {
            setSelected(new Set());
            loadData(false);
          }}
          showToast={showToast}
        />
      )}

      {complianceOpen && (
        <ComplianceTools
          onClose={() => setComplianceOpen(false)}
          onChanged={() => {
            loadTaskTypes();
            loadData(false);
          }}
        />
      )}

      {templatesOpen && (
        <FeedbackTemplatesManager templates={feedbackTemplates} onClose={() => setTemplatesOpen(false)} onChanged={reloadFeedbackTemplates} />
      )}

      {confirmDelete && editingTask && (
        <ConfirmDialog
          title="Delete this task?"
          message={`"${titleOf(editingTask)}" will be permanently removed. A task with time recorded or messages in its discussion is kept as a record and cannot be deleted.`}
          confirmLabel="Delete task"
          tone="danger"
          loading={actionBusy}
          onConfirm={handleDelete}
          onCancel={() => setConfirmDelete(false)}
        />
      )}

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-[70] flex max-w-sm items-start gap-2 rounded-lg border px-4 py-3 text-xs font-semibold shadow-lg animate-scale-in ${
            toast.type === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {toast.type === "success" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
          <span>{toast.message}</span>
          <button type="button" onClick={() => setToast(null)} className="ml-1 opacity-60 hover:opacity-100" aria-label="Dismiss">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}