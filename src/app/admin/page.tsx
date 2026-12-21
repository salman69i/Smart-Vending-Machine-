'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  ShieldCheck,
  Cpu,
  Download,
  RefreshCw,
  AlertTriangle,
  Plus,
  Wrench,
  Package,
  FileSpreadsheet,
  Sliders,
} from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { MachineStatusBadge } from '@/components/machines/status-badge';
import { formatBdt, formatDhakaDateTime, STAFF_ROLES, type RoleName } from '@/lib/shared';

type AdminTab =
  | 'overview'
  | 'machines'
  | 'cycles'
  | 'bookings'
  | 'finance'
  | 'people'
  | 'maintenance'
  | 'reports';

export default function AdminDashboardPage() {
  const { user, loadingUser, locale, socket } = useApp();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<Record<string, unknown> | null>(null);
  const [machines, setMachines] = useState<Array<Record<string, unknown>>>([]);
  const [commands, setCommands] = useState<Array<Record<string, unknown>>>([]);
  const [cycles, setCycles] = useState<Array<Record<string, unknown>>>([]);
  const [bookings, setBookings] = useState<Array<Record<string, unknown>>>([]);
  const [finance, setFinance] = useState<{
    payments: Array<Record<string, unknown>>;
    ledgerEntries: Array<Record<string, unknown>>;
    refunds: Array<Record<string, unknown>>;
  } | null>(null);
  const [expenses, setExpenses] = useState<Array<Record<string, unknown>>>([]);
  const [customers, setCustomers] = useState<Array<Record<string, unknown>>>([]);
  const [staffData, setStaffData] = useState<{ staff: Array<Record<string, unknown>>; roles: Array<Record<string, unknown>> } | null>(null);
  const [tickets, setTickets] = useState<Array<Record<string, unknown>>>([]);
  const [inventory, setInventory] = useState<Array<Record<string, unknown>>>([]);
  const [sheets, setSheets] = useState<{ logs: Array<Record<string, unknown>>; pendingOutbox: number } | null>(null);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [policy, setPolicy] = useState<Record<string, number>>({});
  const [branchId, setBranchId] = useState('');
  const [bannerMsg, setBannerMsg] = useState('');

  // Form states
  const [newMachineCode, setNewMachineCode] = useState('');
  const [newMachineName, setNewMachineName] = useState('');
  const [newCycleCode, setNewCycleCode] = useState('');
  const [newCycleName, setNewCycleName] = useState('');
  const [newCycleMin, setNewCycleMin] = useState('30');
  const [newCyclePrice, setNewCyclePrice] = useState('140');
  const [expenseTitle, setExpenseTitle] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [ticketMachineId, setTicketMachineId] = useState('');
  const [ticketTitle, setTicketTitle] = useState('');

  const isStaff = user?.roleNames?.some((r) => STAFF_ROLES.includes(r as RoleName)) ?? false;
  const isSuperAdmin = user?.roleNames?.includes('SUPER_ADMIN') ?? false;
  const can = useCallback(
    (perm: string) => isSuperAdmin || (user?.permissions?.includes(perm) ?? false),
    [isSuperAdmin, user]
  );

  const loadAll = useCallback(async () => {
    const fetchIf = (allowed: boolean, url: string) =>
      allowed ? fetch(url, { cache: 'no-store' }) : Promise.resolve(null);
    const parse = async (r: Response | null) => (r && r.ok ? (await r.json()).data : null);

    const [ovRes, mRes, cmdRes, cRes, bRes, fRes, expRes, custRes, stRes, tRes, invRes, shRes, audRes, polRes] =
      await Promise.all([
        fetchIf(can('admin.dashboard.view'), '/api/admin/overview'),
        fetchIf(can('machines.view'), '/api/admin/machines'),
        fetchIf(can('machines.view'), '/api/iot/commands'),
        fetchIf(can('pricing.manage'), '/api/admin/cycles'),
        fetchIf(can('bookings.view'), '/api/admin/bookings'),
        fetchIf(can('payments.view'), '/api/admin/payments'),
        fetchIf(can('expenses.manage'), '/api/admin/expenses'),
        fetchIf(can('customers.view'), '/api/admin/customers'),
        fetchIf(can('admin.dashboard.view'), '/api/admin/staff'),
        fetchIf(can('maintenance.view'), '/api/admin/maintenance'),
        fetchIf(can('inventory.manage'), '/api/admin/inventory'),
        fetchIf(can('sheets.sync'), '/api/admin/sheets/sync'),
        fetchIf(can('audit.view'), '/api/admin/audit-logs'),
        fetchIf(can('settings.manage'), '/api/admin/policies'),
      ]);

    const [ov, m, cmd, c, b, f, exp, cust, st, t, inv, sh, aud, pol] = await Promise.all([
      parse(ovRes),
      parse(mRes),
      parse(cmdRes),
      parse(cRes),
      parse(bRes),
      parse(fRes),
      parse(expRes),
      parse(custRes),
      parse(stRes),
      parse(tRes),
      parse(invRes),
      parse(shRes),
      parse(audRes),
      parse(polRes),
    ]);

    if (ov) setOverview(ov);
    if (m) {
      setMachines(m);
      if (m[0]?.branchId) setBranchId(m[0].branchId);
      if (!ticketMachineId && m[0]?.id) setTicketMachineId(m[0].id);
    }
    if (cmd) setCommands(cmd);
    if (c) setCycles(c);
    if (b) setBookings(b);
    if (f) setFinance(f);
    if (exp) setExpenses(exp);
    if (cust) setCustomers(cust);
    if (st) setStaffData(st);
    if (t) setTickets(t);
    if (inv) setInventory(inv);
    if (sh) setSheets(sh);
    if (aud) setAuditLogs(aud);
    if (pol) {
      setPolicy(pol.policy || {});
      if (pol.branchId) setBranchId(pol.branchId);
    }
  }, [ticketMachineId, can]);

  useEffect(() => {
    if (!loadingUser && user && isStaff) loadAll();
  }, [loadingUser, user, isStaff, loadAll]);

  useEffect(() => {
    if (!socket || !user || !isStaff) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const h = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        loadAll();
      }, 4000);
    };
    socket.on('machine:update', h);
    socket.on('session:update', h);
    socket.on('command:uncertain', h);
    return () => {
      if (timer) clearTimeout(timer);
      socket.off('machine:update', h);
      socket.off('session:update', h);
      socket.off('command:uncertain', h);
    };
  }, [socket, user, isStaff, loadAll]);

  const sendMachineCommand = async (machineId: string, command: string) => {
    const res = await fetch('/api/iot/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ machineId, command, reason: `Admin dashboard ${command}` }),
    });
    const json = await res.json();
    setBannerMsg(
      json.ok
        ? `Dispatched ${command} command (${json.data.commandId})`
        : json.error?.message || 'Command failed'
    );
    loadAll();
  };

  const toggleMachineMaintenance = async (m: Record<string, unknown>) => {
    const isMaint = m.operationalState === 'MAINTENANCE_REQUIRED';
    await fetch('/api/admin/machines', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: m.id,
        isEnabled: isMaint,
        operationalState: isMaint ? 'AVAILABLE' : 'MAINTENANCE_REQUIRED',
      }),
    });
    loadAll();
  };

  const createMachine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchId) return;
    const res = await fetch('/api/admin/machines', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branchId,
        machineCode: newMachineCode.toUpperCase(),
        name: newMachineName,
        capacityKg: 8,
      }),
    });
    const json = await res.json();
    if (json.ok) {
      setBannerMsg(
        `Created ${json.data.machine.machineCode}. Provisioned one-time MQTT secret: ${json.data.provisionedMqttSecretOnce}`
      );
      setNewMachineCode('');
      setNewMachineName('');
      loadAll();
    } else {
      setBannerMsg(json.error?.message || 'Failed to add machine');
    }
  };

  const createCycle = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/admin/cycles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branchId,
        code: newCycleCode.toUpperCase(),
        name: newCycleName,
        durationMinutes: Number(newCycleMin),
        priceBdt: Number(newCyclePrice),
      }),
    });
    const json = await res.json();
    setBannerMsg(json.ok ? `Cycle ${json.data.code} created.` : json.error?.message || 'Failed');
    if (json.ok) {
      setNewCycleCode('');
      setNewCycleName('');
      loadAll();
    }
  };

  const addExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/admin/expenses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branchId,
        category: 'MAINTENANCE',
        title: expenseTitle,
        amountBdt: Number(expenseAmount),
      }),
    });
    const json = await res.json();
    if (json.ok) {
      setBannerMsg('Operating expense recorded and posted to double-entry ledger.');
      setExpenseTitle('');
      setExpenseAmount('');
      loadAll();
    }
  };

  const createMaintenanceTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/admin/maintenance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branchId,
        machineId: ticketMachineId,
        title: ticketTitle,
        description: 'Created from Admin Maintenance Console',
        priority: 'MEDIUM',
        type: 'PREVENTIVE',
      }),
    });
    if (res.ok) {
      setBannerMsg('Maintenance ticket created.');
      setTicketTitle('');
      loadAll();
    }
  };

  const resolveTicket = async (id: string) => {
    await fetch('/api/admin/maintenance', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id,
        status: 'RESOLVED',
        summary: 'Safety interlock and machine inspection verified.',
        safetyChecked: true,
        reEnableMachine: true,
      }),
    });
    setBannerMsg('Ticket resolved & machine re-enabled.');
    loadAll();
  };

  const triggerSheetsResync = async () => {
    const res = await fetch('/api/admin/sheets/sync', { method: 'POST' });
    const json = await res.json();
    setBannerMsg(
      json.ok
        ? 'Full Google Sheets resync queued via transactional outbox.'
        : json.error?.message || 'Sync failed'
    );
    loadAll();
  };

  const savePolicies = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/admin/policies', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ branchId, policy }),
    });
    setBannerMsg(res.ok ? 'Branch booking & IoT policies updated.' : 'Failed to save policies');
  };

  if (loadingUser) return <div className="p-8 text-center text-sm text-slate-500">Loading admin portal...</div>;
  if (!user || !isStaff) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <ShieldCheck className="w-10 h-10 text-rose-600 mx-auto" />
        <h1 className="text-xl font-bold">Staff / Administrator Access Required</h1>
        <p className="text-sm text-slate-600">
          Customer accounts cannot access the administration portal. Sign in with an authorized
          staff account.
        </p>
        <Button asChild>
          <Link href="/login">Sign In</Link>
        </Button>
      </div>
    );
  }

  const kpis = (overview?.kpis as Record<string, number>) || {};
  const dailySeries = (overview?.dailySeries as Array<{ date: string; revenue: number; bookings: number }>) || [];
  const utilList = (overview?.machineUtilization as Array<Record<string, unknown>>) || [];
  const envFlags = (overview?.environmentFlags as Record<string, unknown>) || {};

  const tabs: Array<{ id: AdminTab; label: string }> = [
    { id: 'overview', label: 'Overview & Analytics' },
    { id: 'machines', label: 'Machines & ESP32 IoT' },
    { id: 'cycles', label: 'Cycles & Pricing' },
    { id: 'bookings', label: 'Bookings' },
    { id: 'finance', label: 'Payments, Ledger & Expenses' },
    { id: 'people', label: 'Customers & Staff RBAC' },
    { id: 'maintenance', label: 'Maintenance & Inventory' },
    { id: 'reports', label: 'Google Sheets, Reports & Policies' },
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-sky-600" />
            WashFlow BD Administration Portal
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Role: {user.roleNames.join(', ')} • Sandbox Mode:{' '}
            {envFlags.paymentSandboxEnabled ? 'Active (Test Payments)' : 'Disabled'} • MQTT:{' '}
            {String(envFlags.mqttBrokerMode || 'embedded')}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={loadAll}>
            <RefreshCw className="w-4 h-4" /> Refresh
          </Button>
          <Button size="sm" asChild>
            <a href="/api/admin/reports/export?format=xlsx&dataset=bookings">
              <Download className="w-4 h-4" /> Export XLSX
            </a>
          </Button>
        </div>
      </div>

      {bannerMsg && (
        <div className="rounded-xl bg-sky-50 border border-sky-200 px-4 py-3 text-sm text-sky-900">
          {bannerMsg}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex overflow-x-auto sm:flex-wrap gap-1.5 border-b border-slate-200 pb-3">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`shrink-0 whitespace-nowrap px-3 py-2 sm:py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
              tab === t.id
                ? 'bg-sky-600 text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB: OVERVIEW */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4">
            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Machines Online</CardDescription>
                <CardTitle className="text-xl">
                  {kpis.onlineMachines ?? 0} / {kpis.totalMachines ?? 0}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Active Sessions</CardDescription>
                <CardTitle className="text-xl">{kpis.activeSessions ?? 0}</CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Today&apos;s Revenue</CardDescription>
                <CardTitle className="text-xl">{formatBdt(kpis.todayRevenueBdt ?? 0)}</CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Gross Revenue (30d)</CardDescription>
                <CardTitle className="text-xl">{formatBdt(kpis.grossRevenueBdt ?? 0)}</CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Net Profit (After Refunds & Exp)</CardDescription>
                <CardTitle className="text-xl text-emerald-700">
                  {formatBdt(kpis.netProfitBdt ?? 0)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-1">
                <CardDescription>Maintenance Alerts</CardDescription>
                <CardTitle className="text-xl text-amber-700">
                  {kpis.openMaintenanceAlerts ?? 0}
                </CardTitle>
              </CardHeader>
            </Card>
          </div>

          <div className="grid lg:grid-cols-3 gap-6">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Daily Revenue (BDT ৳)</CardTitle>
                <CardDescription>Calculated from confirmed & completed bookings</CardDescription>
              </CardHeader>
              <CardContent className="h-72">
                {dailySeries.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-sm text-slate-400">
                    No booking revenue recorded in period yet.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={dailySeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="revenue" fill="#0284c7" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Machine Utilization & Hints</CardTitle>
                <CardDescription>Usage-based preventive maintenance indicators</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {utilList.map((u) => (
                  <div key={String(u.machineCode)} className="border-b border-slate-100 pb-2 text-xs">
                    <div className="flex justify-between font-semibold">
                      <span>{String(u.machineCode)}</span>
                      <span>{String(u.totalRunCount)} runs</span>
                    </div>
                    <div className="text-slate-500 mt-0.5">{String(u.predictiveMaintenanceHint)}</div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* TAB: MACHINES & IOT */}
      {tab === 'machines' && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Plus className="w-4 h-4" /> Register New Machine & Provision ESP32
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={createMachine} className="grid sm:grid-cols-3 gap-3">
                <Input
                  placeholder="MACHINE_06"
                  value={newMachineCode}
                  onChange={(e) => setNewMachineCode(e.target.value)}
                  required
                />
                <Input
                  placeholder="Smart Washer 06 (8kg)"
                  value={newMachineName}
                  onChange={(e) => setNewMachineName(e.target.value)}
                  required
                />
                <Button type="submit">Add Machine</Button>
              </form>
            </CardContent>
          </Card>

          <div className="grid md:grid-cols-2 gap-4">
            {machines.map((m) => {
              const dev = m.device as Record<string, unknown> | null;
              return (
                <Card key={String(m.id)}>
                  <CardHeader>
                    <div className="flex justify-between items-start">
                      <div>
                        <CardTitle>{String(m.name)}</CardTitle>
                        <CardDescription>
                          {String(m.machineCode)} • ESP32: {String(dev?.deviceId || 'N/A')}
                        </CardDescription>
                      </div>
                      <MachineStatusBadge
                        state={String(m.operationalState)}
                        isOnline={Boolean(dev?.isOnline)}
                        locale={locale}
                      />
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    <div className="text-slate-600">
                      Last Heartbeat:{' '}
                      {dev?.lastHeartbeatAt
                        ? formatDhakaDateTime(String(dev.lastHeartbeatAt), locale)
                        : 'Never'}
                      {' • '}Relay: {dev?.relayActive ? 'ACTIVE' : 'OFF'}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => sendMachineCommand(String(m.id), 'STATUS_REQUEST')}
                      >
                        <Cpu className="w-3.5 h-3.5" /> Status Req
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => sendMachineCommand(String(m.id), 'STOP')}
                      >
                        Stop
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => sendMachineCommand(String(m.id), 'RESET')}
                      >
                        Reset Fault
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => sendMachineCommand(String(m.id), 'EMERGENCY_STOP')}
                      >
                        E-Stop
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => toggleMachineMaintenance(m)}
                      >
                        {m.operationalState === 'MAINTENANCE_REQUIRED' ? 'Enable' : 'Set Maintenance'}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Device Command & Acknowledgement History</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Command ID</th>
                    <th className="py-2 pr-3">Machine</th>
                    <th className="py-2 pr-3">Command</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Reason</th>
                    <th className="py-2">Issued</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {commands.slice(0, 15).map((c) => (
                    <tr key={String(c.id)}>
                      <td className="py-2 pr-3 font-mono">{String(c.commandId).slice(0, 18)}...</td>
                      <td className="py-2 pr-3">{String((c.machine as { machineCode: string })?.machineCode)}</td>
                      <td className="py-2 pr-3 font-semibold">{String(c.command)}</td>
                      <td className="py-2 pr-3">
                        <Badge variant={c.status === 'EXECUTED' ? 'success' : c.status === 'UNCERTAIN' ? 'danger' : 'default'}>
                          {String(c.status)}
                        </Badge>
                      </td>
                      <td className="py-2 pr-3 text-slate-500">{String(c.failureReason || '—')}</td>
                      <td className="py-2">{formatDhakaDateTime(String(c.createdAt), locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB: CYCLES & PRICING */}
      {tab === 'cycles' && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Add Configurable Washing Cycle</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={createCycle} className="grid sm:grid-cols-5 gap-3">
                <Input placeholder="Code (ECO_20)" value={newCycleCode} onChange={(e) => setNewCycleCode(e.target.value)} required />
                <Input placeholder="Cycle Name" value={newCycleName} onChange={(e) => setNewCycleName(e.target.value)} required />
                <Input type="number" placeholder="Minutes" value={newCycleMin} onChange={(e) => setNewCycleMin(e.target.value)} required />
                <Input type="number" placeholder="Price BDT" value={newCyclePrice} onChange={(e) => setNewCyclePrice(e.target.value)} required />
                <Button type="submit">Add Cycle</Button>
              </form>
            </CardContent>
          </Card>

          <div className="grid md:grid-cols-3 gap-4">
            {cycles.map((c) => (
              <Card key={String(c.id)}>
                <CardHeader>
                  <CardTitle>{String(c.name)}</CardTitle>
                  <CardDescription>{String(c.code)} • {String(c.durationMinutes)} min</CardDescription>
                </CardHeader>
                <CardContent className="flex items-center justify-between">
                  <span className="text-xl font-bold">{formatBdt(String(c.priceBdt))}</span>
                  <Badge variant={c.isActive ? 'success' : 'default'}>
                    {c.isActive ? 'ACTIVE' : 'INACTIVE'}
                  </Badge>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* TAB: BOOKINGS */}
      {tab === 'bookings' && (
        <Card>
          <CardHeader>
            <CardTitle>All Branch Bookings</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Booking #</th>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Machine</th>
                  <th className="py-2 pr-3">Cycle</th>
                  <th className="py-2 pr-3">Paid</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {bookings.map((b) => (
                  <tr key={String(b.id)}>
                    <td className="py-2 pr-3 font-mono">{String(b.bookingNumber)}</td>
                    <td className="py-2 pr-3">{String((b.user as { fullName: string })?.fullName)}</td>
                    <td className="py-2 pr-3">{String((b.machine as { machineCode: string })?.machineCode)}</td>
                    <td className="py-2 pr-3">{String((b.cycle as { name: string })?.name)}</td>
                    <td className="py-2 pr-3 font-semibold">{formatBdt(String(b.paidAmountBdt))}</td>
                    <td className="py-2 pr-3"><Badge>{String(b.status)}</Badge></td>
                    <td className="py-2">
                      {b.status === 'CONFIRMED' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await fetch(`/api/bookings/${b.id}/cancel`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ reason: 'Admin downtime/force cancel' }),
                            });
                            loadAll();
                          }}
                        >
                          Cancel & Refund
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* TAB: FINANCE, LEDGER & EXPENSES */}
      {tab === 'finance' && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Record Operating Expense</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={addExpense} className="grid sm:grid-cols-3 gap-3">
                <Input placeholder="Expense title (e.g. Monthly Electricity)" value={expenseTitle} onChange={(e) => setExpenseTitle(e.target.value)} required />
                <Input type="number" placeholder="Amount BDT" value={expenseAmount} onChange={(e) => setExpenseAmount(e.target.value)} required />
                <Button type="submit">Record Expense</Button>
              </form>
            </CardContent>
          </Card>

          <div className="grid lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle>Immutable Double-Entry Ledger</CardTitle>
              </CardHeader>
              <CardContent className="overflow-x-auto max-h-96">
                <table className="w-full text-xs text-left">
                  <thead className="border-b text-slate-500">
                    <tr>
                      <th className="py-2 pr-2">Account</th>
                      <th className="py-2 pr-2">Dir</th>
                      <th className="py-2 pr-2">Amount</th>
                      <th className="py-2">Description</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {(finance?.ledgerEntries || []).slice(0, 25).map((le) => (
                      <tr key={String(le.id)}>
                        <td className="py-2 pr-2 font-mono">
                          {String((le.account as { code: string })?.code)}
                        </td>
                        <td className="py-2 pr-2">
                          <Badge variant={le.direction === 'DEBIT' ? 'info' : 'success'}>
                            {String(le.direction)}
                          </Badge>
                        </td>
                        <td className="py-2 pr-2 font-semibold">{formatBdt(String(le.amountBdt))}</td>
                        <td className="py-2 text-slate-600">
                          {String(le.description)} {le.isSandbox ? '(SBX)' : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Operating Expenses ({expenses.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {expenses.map((ex) => (
                  <div key={String(ex.id)} className="flex justify-between text-xs border-b pb-2">
                    <div>
                      <div className="font-semibold">{String(ex.title)}</div>
                      <div className="text-slate-500">{String(ex.category)}</div>
                    </div>
                    <div className="font-bold text-rose-700">{formatBdt(String(ex.amountBdt))}</div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* TAB: CUSTOMERS & STAFF */}
      {tab === 'people' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Customers ({customers.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {customers.map((c) => {
                const wallet = c.wallet as { balanceBdt?: string; isFrozen?: boolean } | null;
                return (
                  <div key={String(c.id)} className="flex items-center justify-between text-xs border-b pb-2">
                    <div>
                      <div className="font-semibold">{String(c.fullName)}</div>
                      <div className="text-slate-500">{String(c.phone)} • Bal: {formatBdt(wallet?.balanceBdt ?? 0)}</div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await fetch('/api/admin/customers', {
                          method: 'PATCH',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ userId: c.id, freezeWallet: !wallet?.isFrozen }),
                        });
                        loadAll();
                      }}
                    >
                      {wallet?.isFrozen ? 'Unfreeze' : 'Freeze Wallet'}
                    </Button>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Staff & Roles ({staffData?.staff.length ?? 0})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {(staffData?.staff || []).map((s) => (
                <div key={String(s.id)} className="flex items-center justify-between text-xs border-b pb-2">
                  <div>
                    <div className="font-semibold">{String(s.fullName)}</div>
                    <div className="text-slate-500">{String(s.phone)}</div>
                  </div>
                  <Badge variant="info">
                    {((s.roles as Array<{ role: { name: string } }>) || [])
                      .map((r) => r.role.name)
                      .join(', ')}
                  </Badge>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB: MAINTENANCE & INVENTORY */}
      {tab === 'maintenance' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-amber-600" /> Maintenance Tickets
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={createMaintenanceTicket} className="flex gap-2">
                <Input placeholder="New ticket title..." value={ticketTitle} onChange={(e) => setTicketTitle(e.target.value)} required />
                <Button type="submit" size="sm">Create</Button>
              </form>
              <div className="space-y-2.5">
                {tickets.map((t) => (
                  <div key={String(t.id)} className="p-3 rounded-xl border text-xs space-y-1.5">
                    <div className="flex justify-between font-semibold">
                      <span>{String(t.title)}</span>
                      <Badge variant={t.status === 'RESOLVED' ? 'success' : 'warning'}>{String(t.status)}</Badge>
                    </div>
                    <div className="text-slate-500">
                      Machine: {String((t.machine as { machineCode: string })?.machineCode)} • Priority: {String(t.priority)}
                    </div>
                    {t.status !== 'RESOLVED' && (
                      <Button size="sm" variant="secondary" onClick={() => resolveTicket(String(t.id))}>
                        Resolve & Safety Check Pass
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Package className="w-4 h-4 text-sky-600" /> Inventory & Low-Stock Alerts
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {inventory.map((i) => {
                const low = Number(i.quantity) <= Number(i.reorderLevel);
                return (
                  <div key={String(i.id)} className="flex items-center justify-between text-xs border-b pb-2">
                    <div>
                      <div className="font-semibold">{String(i.name)} ({String(i.sku)})</div>
                      <div className="text-slate-500">
                        Qty: {String(i.quantity)} {String(i.unit)} • Reorder at {String(i.reorderLevel)}
                      </div>
                    </div>
                    {low ? (
                      <Badge variant="danger">
                        <AlertTriangle className="w-3 h-3" /> Low Stock
                      </Badge>
                    ) : (
                      <Badge variant="success">In Stock</Badge>
                    )}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB: GOOGLE SHEETS, REPORTS & POLICIES */}
      {tab === 'reports' && (
        <div className="space-y-6">
          <div className="grid lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" /> Google Sheets Synchronization & Exports
                </CardTitle>
                <CardDescription>
                  Pending Outbox Jobs: {sheets?.pendingOutbox ?? 0}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={triggerSheetsResync}>
                    Trigger Full Sheets Resync
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <a href="/api/admin/reports/export?format=csv&dataset=bookings">Export Bookings CSV</a>
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <a href="/api/admin/reports/export?format=xlsx&dataset=payments">Export Payments XLSX</a>
                  </Button>
                </div>
                <div className="space-y-1.5 text-xs max-h-48 overflow-y-auto">
                  {(sheets?.logs || []).slice(0, 10).map((l) => (
                    <div key={String(l.id)} className="flex justify-between border-b py-1">
                      <span className="font-mono">{String(l.tabName)}</span>
                      <Badge variant={l.status === 'SUCCESS' ? 'success' : 'danger'}>{String(l.status)}</Badge>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-sky-600" /> Configurable Booking & IoT Policies
                </CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={savePolicies} className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="text-slate-600">Hold Seconds (default 180)</label>
                    <Input
                      type="number"
                      value={policy.holdDurationSeconds ?? 180}
                      onChange={(e) => setPolicy({ ...policy, holdDurationSeconds: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <label className="text-slate-600">Full Refund Cutoff (min)</label>
                    <Input
                      type="number"
                      value={policy.fullRefundCutoffMinutes ?? 60}
                      onChange={(e) => setPolicy({ ...policy, fullRefundCutoffMinutes: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <label className="text-slate-600">ACK Timeout (sec)</label>
                    <Input
                      type="number"
                      value={policy.ackTimeoutSeconds ?? 20}
                      onChange={(e) => setPolicy({ ...policy, ackTimeoutSeconds: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <label className="text-slate-600">Offline Threshold (sec)</label>
                    <Input
                      type="number"
                      value={policy.offlineThresholdSeconds ?? 30}
                      onChange={(e) => setPolicy({ ...policy, offlineThresholdSeconds: Number(e.target.value) })}
                    />
                  </div>
                  <div className="col-span-2">
                    <Button type="submit" size="sm">Save Branch Policies</Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Security Audit Logs</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs max-h-64 overflow-y-auto">
              {auditLogs.slice(0, 20).map((a) => (
                <div key={String(a.id)} className="flex justify-between border-b py-1.5">
                  <span>
                    <strong className="font-mono">{String(a.action)}</strong> on {String(a.entityType)}
                  </span>
                  <span className="text-slate-500">{formatDhakaDateTime(String(a.createdAt), locale)}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
