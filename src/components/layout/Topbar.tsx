"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  Search,
  User,
  Menu,
  AlertCircle,
  ShieldCheck,
  RotateCcw,
  LogOut,
  Loader2,
  ClipboardList,
  CheckCircle2,
  CalendarClock,
  ArrowRightLeft,
  Megaphone,
  CheckCheck,
  X,
  Building2,
  Check,
  UploadCloud,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { getInitials, localISODate } from "@/lib/format";
import { getPageTitle, roleLabelFor, type SessionUser } from "./navConfig";
import CommandPalette from "./CommandPalette";
import WhatsNew from "./WhatsNew";
import { useLogout } from "./useLogout";
import { hasFeature } from "@/lib/features";
import WorkSession from "@/components/time/WorkSession";
import { HelpLauncher } from "@/components/help/HelpCenter";
import Avatar, { forgetPeoplePhotos } from "@/components/ui/Avatar";
import ImagePicker from "@/components/ui/ImagePicker";

interface TopbarProps {
  user: SessionUser;
  onMenuClick: () => void;
}

interface Counts {
  overdue: number;
  changes: number;
  review: number;
}


interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  priority: string;
  created_at: string;
  read_at: string | null;
}

const TYPE_LOOK: Record<string, { icon: LucideIcon; style: string }> = {
  task_assigned: { icon: ClipboardList, style: "bg-navy/10 text-navy" },
  portal_upload: { icon: UploadCloud, style: "bg-orange-50 text-accent" },
  task_reviewer: { icon: ShieldCheck, style: "bg-violet-50 text-violet-600" },
  task_submitted: { icon: ShieldCheck, style: "bg-violet-50 text-violet-600" },
  task_changes: { icon: RotateCcw, style: "bg-amber-50 text-amber-600" },
  task_approved: { icon: CheckCircle2, style: "bg-emerald-50 text-emerald-600" },
  task_deadline: { icon: CalendarClock, style: "bg-rose-50 text-rose-600" },
  task_reassigned: { icon: ArrowRightLeft, style: "bg-slate-100 text-slate-600" },
  announcement: { icon: Megaphone, style: "bg-emerald-50 text-emerald-600" },
  transfer_request: { icon: ArrowRightLeft, style: "bg-amber-50 text-amber-600" },
  transfer_declined: { icon: ArrowRightLeft, style: "bg-rose-50 text-rose-600" },
  task_handover: { icon: ClipboardList, style: "bg-blue-50 text-blue-600" },
  queue_changed: { icon: ClipboardList, style: "bg-violet-50 text-violet-600" },
  task_not_started: { icon: CalendarClock, style: "bg-amber-50 text-amber-600" },
  task_due_soon: { icon: CalendarClock, style: "bg-amber-50 text-amber-600" },
  task_overdue: { icon: AlertCircle, style: "bg-rose-50 text-rose-600" },
  statutory_risk: { icon: AlertCircle, style: "bg-rose-100 text-rose-700" },
  escalation_list: { icon: AlertCircle, style: "bg-rose-100 text-rose-700" },
  time_approval: { icon: CalendarClock, style: "bg-amber-50 text-amber-600" },
  leave_request: { icon: CalendarClock, style: "bg-blue-50 text-blue-600" },
  upgrade_request: { icon: Bell, style: "bg-violet-50 text-violet-600" },
  review_waiting: { icon: ShieldCheck, style: "bg-violet-50 text-violet-600" },
  timer_auto_stopped: { icon: Bell, style: "bg-slate-100 text-slate-600" },
  billing_ready: { icon: ClipboardList, style: "bg-amber-50 text-amber-600" },
  proposal_accepted: { icon: CheckCircle2, style: "bg-emerald-50 text-emerald-600" },
  proposal_declined: { icon: AlertCircle, style: "bg-rose-50 text-rose-600" },
  tasks_unassigned: { icon: AlertCircle, style: "bg-amber-50 text-amber-600" },
  support_reply: { icon: Bell, style: "bg-emerald-50 text-emerald-600" },
  support_request: { icon: AlertCircle, style: "bg-violet-50 text-violet-600" },
  support_message: { icon: Bell, style: "bg-violet-50 text-violet-600" },
  support_feedback: { icon: Bell, style: "bg-slate-100 text-slate-600" },
  chat_mention: { icon: Bell, style: "bg-rose-50 text-rose-600" },
  chat_dm: { icon: Bell, style: "bg-blue-50 text-blue-600" },
  chat_task: { icon: Bell, style: "bg-violet-50 text-violet-600" },
};

function timeAgo(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 172800) return "yesterday";
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

export default function Topbar({ user, onMenuClick }: TopbarProps) {
  const [photo, setPhoto] = useState<string | null>(user.avatarUrl || null);
  const pathname = usePathname();
  const router = useRouter();
  const { logout, loggingOut } = useLogout();
  const [supabase] = useState(() => createClient());

  const [openMenu, setOpenMenu] = useState<"notifications" | "user" | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [feedError, setFeedError] = useState(false);
  const [marking, setMarking] = useState(false);
  const [unread, setUnread] = useState(0);
  const [toast, setToast] = useState<NotificationRow | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [firms, setFirms] = useState<{ org_id: string; name: string; role: string; is_current: boolean }[]>([]);
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);

  // Firms this person can switch between (loaded when the account menu opens)
  useEffect(() => {
    if (openMenu !== "user") return;
    supabase.rpc("my_firms").then(({ data }) => setFirms((data as { org_id: string; name: string; role: string; is_current: boolean }[]) || []));
  }, [openMenu, supabase]);

  async function switchFirm(orgId: string) {
    setSwitchingTo(orgId);
    const { error } = await supabase.rpc("set_active_org", { p_org: orgId });
    if (error) {
      setSwitchingTo(null);
      return;
    }
    window.location.href = "/"; // reload so every page shows the new firm
  }

  const menuRef = useRef<HTMLDivElement>(null);
  const lastFetchRef = useRef(0);
  const toastTimer = useRef<number | null>(null);
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  const roleLabel = roleLabelFor(user);

  /* ---------- Action-item counts (count-only queries, throttled to 60s) ---------- */
  const loadCounts = useCallback(
    async (force = false) => {
      const now = Date.now();
      if (!force && now - lastFetchRef.current < 60000) return;
      lastFetchRef.current = now;
      const today = localISODate();

      try {
        let overdueQ = supabase.from("tasks").select("id", { count: "exact", head: true }).neq("stage", "Approved").lt("due_date", today);
        let changesQ = supabase.from("tasks").select("id", { count: "exact", head: true }).eq("stage", "Changes Required");
        if (!user.isAdmin) {
          overdueQ = overdueQ.eq("assigned_to", user.id);
          changesQ = changesQ.eq("assigned_to", user.id);
        }
        const reviewQ = user.isReviewer
          ? (() => {
              let q = supabase.from("tasks").select("id", { count: "exact", head: true }).eq("stage", "Submitted for Review");
              if (!user.isAdmin) q = q.eq("reviewer_id", user.id);
              return q;
            })()
          : null;

        const [o, c, r] = await Promise.all([overdueQ, changesQ, reviewQ ?? Promise.resolve({ count: 0 })]);
        setCounts({ overdue: o.count || 0, changes: c.count || 0, review: r.count || 0 });
      } catch (error) {
        console.error("Notification count error:", error);
      }
    },
    [supabase, user.id, user.isAdmin, user.isReviewer]
  );

  /* ---------- Notifications feed ---------- */
  const loadNotifications = useCallback(async () => {
    const [listRes, countRes] = await Promise.all([
      supabase
        .from("notifications")
        .select("id, type, title, body, link, priority, created_at, read_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(30),
      supabase.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", user.id).is("read_at", null),
    ]);
    if (listRes.error || countRes.error) {
      setFeedError(true);
      return;
    }
    setFeedError(false);
    setNotifications((listRes.data || []) as NotificationRow[]);
    setUnread(countRes.count || 0);
  }, [supabase, user.id]);

  useEffect(() => {
    loadCounts(true);
    loadNotifications();
    const onFocus = () => {
      loadCounts();
      loadNotifications();
    };
    window.addEventListener("focus", onFocus);

    const channel = supabase
      .channel(`notif-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${user.id}` }, (payload) => {
        if (payload.eventType === "INSERT") {
          const n = payload.new as NotificationRow;
          setNotifications((list) => [n, ...list.filter((x) => x.id !== n.id)].slice(0, 30));
          setUnread((u) => u + 1);
          // On the dashboard, important items appear as popups instead
          if (!(pathRef.current === "/" && n.priority === "important")) {
            setToast(n);
            if (toastTimer.current) window.clearTimeout(toastTimer.current);
            toastTimer.current = window.setTimeout(() => setToast(null), 6000);
          }
          loadCounts(true);
        } else if (payload.eventType === "UPDATE") {
          const n = payload.new as NotificationRow;
          setNotifications((list) => list.map((x) => (x.id === n.id ? { ...x, read_at: n.read_at } : x)));
          supabase
            .from("notifications")
            .select("id", { count: "exact", head: true })
            .eq("user_id", user.id)
            .is("read_at", null)
            .then(({ count }) => setUnread(count || 0));
        }
      })
      .subscribe();

    return () => {
      window.removeEventListener("focus", onFocus);
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      supabase.removeChannel(channel);
    };
  }, [loadCounts, loadNotifications, supabase, user.id]);

  // The getting-started checklist can open the account menu (to add a photo)
  useEffect(() => {
    const open = () => setOpenMenu("user");
    window.addEventListener("duesk:open-account-menu", open);
    return () => window.removeEventListener("duesk:open-account-menu", open);
  }, []);

  // Refresh (throttled) and close menus on navigation
  useEffect(() => {
    setOpenMenu(null);
    loadCounts();
  }, [pathname, loadCounts]);

  async function openNotification(n: NotificationRow) {
    setOpenMenu(null);
    setToast(null);
    if (!n.read_at) {
      const now = new Date().toISOString();
      setNotifications((list) => list.map((x) => (x.id === n.id ? { ...x, read_at: now } : x)));
      setUnread((u) => Math.max(0, u - 1));
      const { error } = await supabase.from("notifications").update({ read_at: now }).eq("id", n.id).eq("user_id",user.id);
      if (error) await loadNotifications();
    }
    if (n.link?.startsWith("/")) {
      try {
        const url = new URL(n.link, window.location.origin);
        if (url.origin === window.location.origin) router.push(url.pathname + url.search + url.hash);
      } catch { /* A malformed notification must not prevent the others opening. */ }
    }
  }

  async function markAllRead() {
    if (marking) return;
    setMarking(true);
    const { error } = await supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("user_id", user.id).is("read_at", null);
    if (error) setFeedError(true);
    else await loadNotifications();
    setMarking(false);
  }

  /* ---------- Close dropdowns on outside click / Escape ---------- */
  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpenMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openMenu]);

  /* ---------- Quick navigation palette (Ctrl/Cmd + K) ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* ---------- Action items ---------- */
  const actionItems = user.isPlatformHome ? [] : [
    { key: "overdue", label: user.isAdmin ? "Overdue (firm)" : "Overdue", count: counts?.overdue || 0, href: "/tasks", icon: AlertCircle, style: "bg-rose-50 text-rose-600" },
    { key: "changes", label: "Changes required", count: counts?.changes || 0, href: "/tasks", icon: RotateCcw, style: "bg-amber-50 text-amber-600" },
    ...(user.isReviewer
      ? [{ key: "review", label: "To review", count: counts?.review || 0, href: "/reviewer-queue?tab=pending", icon: ShieldCheck, style: "bg-violet-50 text-violet-600" }]
      : []),
  ];

  return (
    <>
      <header className="relative z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border/80 bg-surface/90 px-4 shadow-[0_1px_0_rgb(255_255_255/0.6)_inset] backdrop-blur-xl sm:px-6">
        {/* Left: menu + page title */}
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onMenuClick}
            className="rounded-md p-1.5 text-text-muted transition hover:bg-surface-alt hover:text-text-main lg:hidden"
            aria-label="Open navigation"
          >
            <Menu className="h-5 w-5" />
          </button>
          <h2 className="truncate text-sm font-semibold text-text-main">{getPageTitle(pathname)}</h2>
        </div>

        {/* Right: search, notifications, user */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2" ref={menuRef}>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex items-center gap-2 rounded-lg border border-border bg-surface-alt px-2.5 py-1.5 text-xs text-text-muted transition hover:border-navy/30 hover:text-text-main"
            aria-label="Quick navigation"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Search or jump to…</span>
            <kbd className="hidden rounded border border-border bg-surface px-1.5 py-0.5 font-sans text-[10px] font-semibold md:inline">Ctrl K</kbd>
          </button>

          <WhatsNew />

          {/* On phones anchor both edges to the full header, not the bell. */}
          <div className="sm:relative">
            <button
              type="button"
              onClick={() => {
                setOpenMenu(openMenu === "notifications" ? null : "notifications");
                loadCounts(true);
              }}
              className="relative rounded-md p-1.5 text-text-muted transition hover:bg-surface-alt hover:text-text-main"
              aria-label={`Notifications${unread > 0 ? ` (${unread} unread)` : ""}`}
              aria-controls={openMenu === "notifications" ? "notification-feed" : undefined}
              aria-expanded={openMenu === "notifications"}
            >
              <Bell className="h-5 w-5" />
              {unread > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[9px] font-semibold text-white">
                  {unread > 9 ? "9+" : unread}
                </span>
              )}
            </button>

            {openMenu === "notifications" && (
              <div id="notification-feed" role="region" aria-label="Notifications" className="absolute inset-x-3 top-full z-50 mt-2 max-h-[calc(100dvh-5rem-env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain sm:left-auto sm:right-0 sm:w-[26rem] origin-top-right animate-pop-in rounded-xl border border-border bg-surface shadow-xl">
                <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-1 border-b border-border bg-surface px-3 py-2">
                  <div>
                    <p className="text-sm font-semibold text-text-main">Notifications</p>
                    <p className="text-[11px] text-text-muted">{unread > 0 ? `${unread} unread` : "You're all caught up"}</p>
                  </div>
                  {unread > 0 && (
                    <button type="button" onClick={markAllRead} disabled={marking} className="inline-flex min-h-10 items-center gap-1 text-[11px] font-semibold text-navy hover:underline">
                      <CheckCheck className="h-3.5 w-3.5" /> Mark all read
                    </button>
                  )}
                </div>

                {/* Action items */}
                <div className={actionItems.length ? "flex flex-wrap gap-1.5 border-b border-border px-3 py-2" : "hidden"}>
                  {actionItems.map((a) => {
                    const Icon = a.icon;
                    return (
                      <Link
                        key={a.key}
                        href={a.href}
                        className={`flex min-h-9 flex-auto items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition hover:opacity-80 ${a.style}`}
                        title={a.label}
                      >
                        <Icon className="h-3 w-3" />
                        <span className="truncate">{a.label}</span>
                        <span className="font-semibold">{a.count}</span>
                      </Link>
                    );
                  })}
                </div>

                {/* Feed */}
                <div className="max-h-none sm:max-h-[min(24rem,60dvh)] sm:overflow-y-auto">
                  {feedError ? (
                    <div role="alert" className="p-4 text-xs">Couldn’t refresh notifications. <button onClick={loadNotifications} className="font-semibold underline">Try again</button></div>
                  ) : notifications.length === 0 ? (
                    <p className="px-4 py-8 text-center text-xs text-text-muted">No notifications yet.</p>
                  ) : (
                    notifications.map((n) => {
                      const look = TYPE_LOOK[n.type] || { icon: Bell, style: "bg-surface-alt text-text-muted" };
                      const Icon = look.icon;
                      return (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => openNotification(n)}
                          className={`flex w-full items-start gap-3 border-b border-border/60 px-4 py-2.5 text-left text-xs transition last:border-0 hover:bg-surface-alt ${
                            n.read_at ? "" : "bg-navy/[0.03]"
                          }`}
                        >
                          <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${look.style}`}>
                            <Icon className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className={`block [overflow-wrap:anywhere] ${n.read_at ? "font-medium text-text-main" : "font-semibold text-navy"}`}>{n.title}</span>
                            {n.body && <span className="block [overflow-wrap:anywhere] text-[11px] text-text-muted">{n.body}</span>}
                            <span className="mt-0.5 block text-[10px] text-text-muted">{timeAgo(n.created_at)}</span>
                          </span>
                          {!n.read_at && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-navy" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="h-6 w-px bg-border" />

          {/* User menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === "user" ? null : "user")}
              className="flex items-center gap-2 rounded-lg p-1 transition hover:bg-surface-alt"
              aria-expanded={openMenu === "user"}
              aria-label="Account menu"
            >
              <Avatar name={user.name} url={photo} seed={user.id} size="sm" className="h-8 w-8" />
              <div className="hidden text-left text-xs sm:block">
                <p className="max-w-[140px] truncate font-semibold leading-tight text-text-main">{user.name}</p>
                <p className="leading-tight text-text-muted">{roleLabel}</p>
              </div>
            </button>

            {openMenu === "user" && (
              <div className="absolute right-0 top-full z-50 mt-2 w-64 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-5rem)] origin-top-right overflow-y-auto rounded-xl border border-border bg-surface shadow-xl animate-pop-in">
                <div className="border-b border-border px-4 py-3">
                  <ImagePicker
                    endpoint="/api/profile/avatar"
                    current={photo}
                    label="photo"
                    preview={<Avatar name={user.name} url={photo} seed={user.id} size="lg" />}
                    onChange={(url) => {
                      setPhoto(url);
                      forgetPeoplePhotos();
                    }}
                  />
                </div>
                <div className="flex items-center gap-3 border-b border-border px-4 py-3">
                  <div className="min-w-0 text-xs">
                    <p className="truncate font-semibold text-text-main">{user.name}</p>
                    <p className="truncate text-text-muted">{user.email}</p>
                    <p className="truncate text-[10px] font-semibold uppercase tracking-wide text-accent">{user.designation || roleLabel}</p>
                  </div>
                </div>
                {firms.length > 1 && (
                  <div className="border-b border-border p-2">
                    <p className="px-2 pb-1 pt-0.5 text-[11px] font-semibold text-text-muted">Switch firm</p>
                    {firms.map((f) => (
                      <button
                        key={f.org_id}
                        type="button"
                        disabled={f.is_current || !!switchingTo}
                        onClick={() => switchFirm(f.org_id)}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs transition hover:bg-surface-alt disabled:cursor-default disabled:hover:bg-transparent"
                      >
                        <Building2 className="h-4 w-4 shrink-0 text-text-muted" />
                        <span className="min-w-0 flex-1">
                          <span className={`block truncate ${f.is_current ? "font-semibold text-navy" : "text-text-main"}`}>{f.name}</span>
                          <span className="block text-[10px] capitalize text-text-muted">{f.role}</span>
                        </span>
                        {switchingTo === f.org_id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-text-muted" />
                        ) : f.is_current ? (
                          <Check className="h-3.5 w-3.5 text-navy" />
                        ) : null}
                      </button>
                    ))}
                  </div>
                )}
                <div className="p-2">
                  <Link href="/security" className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs font-medium text-text-main transition hover:bg-surface-alt">
                    <ShieldCheck className="h-4 w-4 text-text-muted" /> Sign-in security
                  </Link>
                  <button
                    type="button"
                    onClick={logout}
                    disabled={loggingOut}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs font-medium text-danger transition hover:bg-rose-50 disabled:opacity-50"
                  >
                    {loggingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
                    {loggingOut ? "Signing out..." : "Sign out"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Firm tools: not part of the Duesk staff console */}
      {!user.isPlatformHome && <WorkSession userId={user.id} attendance={hasFeature(user, "attendance")} />}
      {!user.isPlatformHome && <HelpLauncher />}

      {/* New-notification toast */}
      {toast && !openMenu && (
        <div className="fixed right-4 top-16 z-[70] w-80 max-w-[calc(100vw-2rem)] animate-scale-in">
          <div className="flex items-start gap-3 rounded-xl border border-border bg-surface p-3 shadow-xl">
            {(() => {
              const look = TYPE_LOOK[toast.type] || { icon: Bell, style: "bg-surface-alt text-text-muted" };
              const Icon = look.icon;
              return (
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${look.style}`}>
                  <Icon className="h-4 w-4" />
                </span>
              );
            })()}
            <button type="button" onClick={() => openNotification(toast)} className="min-w-0 flex-1 text-left text-xs">
              <span className="block truncate font-semibold text-navy">{toast.title}</span>
              {toast.body && <span className="line-clamp-2 block text-[11px] text-text-muted">{toast.body}</span>}
            </button>
            <button type="button" onClick={() => setToast(null)} className="text-text-muted hover:text-text-main" aria-label="Dismiss">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {paletteOpen && <CommandPalette user={user} onClose={() => setPaletteOpen(false)} />}
    </>
  );
}