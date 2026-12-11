import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';

interface PlanLimits {
  planId: string | null;
  planName: string;
  status: string;
  maxContracts: number;
  maxCustomers: number;
  maxTechnicians: number;
  maxTeamSeats: number;
  maxQuotationsMonthly: number;
  maxInvoicesMonthly: number;
  maxInventory: number;
  currentContractCount: number;
  currentCustomerCount: number;
  currentTechnicianCount: number;
  currentTeamSeats: number;
  currentQuotationsThisMonth: number;
  currentInvoicesThisMonth: number;
  currentInventoryCount: number;
  isLoading: boolean;
  refetch: () => void;
}

type PlanLimitsData = Omit<PlanLimits, 'isLoading' | 'refetch'>;

// ─── Shared cache ─────────────────────────────────────────────────────────
// The header and the page both call usePlanLimits for the same org on every
// page view. They now share one load (and its result for a few seconds)
// instead of each sending their own requests. refetch() always reloads.
const CACHE_MS = 5_000;
const sharedLoads = new Map<string, { promise: Promise<PlanLimitsData | null>; at: number }>();

function loadPlanLimitsShared(orgId: string, force: boolean): Promise<PlanLimitsData | null> {
  const cached = sharedLoads.get(orgId);
  if (!force && cached && Date.now() - cached.at < CACHE_MS) return cached.promise;
  const promise = loadPlanLimits(orgId);
  sharedLoads.set(orgId, { promise, at: Date.now() });
  // a failed load is not kept, so the next caller tries again
  promise.then((r) => { if (!r) sharedLoads.delete(orgId); });
  return promise;
}

// Counts for one org in a single database call (function get_plan_usage).
// Falls back to the original one-request-per-count path if that function
// is not installed yet, so this works before and after the migration.
async function loadCounts(orgId: string, quotaStartStr: string | null) {
  const { data, error } = await supabase.rpc('get_plan_usage', {
    p_org_id: orgId,
    p_quota_start: quotaStartStr,
  });
  if (!error && data) {
    const d = data as Record<string, number>;
    return {
      customerCount: d.customers ?? 0,
      contractCount: d.contracts ?? 0,
      technicianCount: d.technicians ?? 0,
      inventoryCount: d.inventory ?? 0,
      teamCount: d.team_seats ?? 0,
      quotationsCount: d.quotations ?? 0,
      invoicesCount: d.invoices ?? 0,
    };
  }
  return loadCountsOneByOne(orgId, quotaStartStr);
}

async function loadCountsOneByOne(orgId: string, quotaStartStr: string | null) {
  const { count: customerCount } = await supabase
    .from('customers')
    .select('*', { count: 'exact', head: true })
    .eq('org_id', orgId);

  const { count: contractCount } = await supabase
    .from('contracts')
    .select('*', { count: 'exact', head: true })
    .eq('org_id', orgId);

  const { count: technicianCount } = await supabase
    .from('technicians')
    .select('*', { count: 'exact', head: true })
    .eq('org_id', orgId);

  const { count: inventoryCount } = await supabase
    .from('inventory_items')
    .select('*', { count: 'exact', head: true })
    .eq('org_id', orgId)
    .eq('is_active', true);

  let teamCount = 0;
  const { data: orgData, error: orgError } = await supabase
    .from('organizations')
    .select('owner_id')
    .eq('id', orgId)
    .single();
  if (!orgError && orgData?.owner_id) {
    const { data: membersData } = await supabase
      .from('memberships')
      .select('user_id')
      .eq('org_id', orgId);
    if (membersData) {
      teamCount = membersData.filter(m => m.user_id !== orgData.owner_id).length;
    }
  } else {
    const { count } = await supabase
      .from('memberships')
      .select('*', { count: 'exact', head: true })
      .eq('org_id', orgId);
    teamCount = count || 0;
  }

  let quotationsQuery = supabase
    .from('quotations')
    .select('*', { count: 'exact', head: true })
    .eq('org_id', orgId);
  if (quotaStartStr) quotationsQuery = quotationsQuery.gte('created_at', quotaStartStr);
  const { count: quotationsCount } = await quotationsQuery;

  let invoicesQuery = supabase
    .from('invoices')
    .select('*', { count: 'exact', head: true })
    .eq('org_id', orgId);
  if (quotaStartStr) invoicesQuery = invoicesQuery.gte('created_at', quotaStartStr);
  const { count: invoicesCount } = await invoicesQuery;

  return {
    customerCount: customerCount || 0,
    contractCount: contractCount || 0,
    technicianCount: technicianCount || 0,
    inventoryCount: inventoryCount || 0,
    teamCount,
    quotationsCount: quotationsCount || 0,
    invoicesCount: invoicesCount || 0,
  };
}

async function loadPlanLimits(orgId: string): Promise<PlanLimitsData | null> {
  try {
    // 1. Get subscription and plan
    const { data: subData, error: subError } = await supabase
      .from('subscriptions')
      .select('plan_id, status, start_date, plan:subscription_plans!fk_subscriptions_plan(*)')
      .eq('org_id', orgId)
      .maybeSingle();

    if (subError) throw subError;

    const plan: any = subData?.plan || {
      max_contracts: 0,
      max_customers: 0,
      max_technicians: 0,
      max_team_seats: 0,
      max_quotations_monthly: 0,
      max_invoices_monthly: 0,
      max_inventory: 0,
      name: 'Free',
    };
    const planId = subData?.plan_id || null;
    const status = subData?.status || 'inactive';

    // 2. Determine date filter for quotations and invoices (unchanged rules)
    let quotaStartDate: Date | null = null;
    let useTotalForTrial = false;

    if (status === 'trial' && subData?.start_date) {
      // For trial users: count all quotations/invoices created since trial start
      useTotalForTrial = true;
      quotaStartDate = new Date(subData.start_date);
      quotaStartDate.setHours(0, 0, 0, 0);
    } else if (subData?.start_date) {
      // For paid users: billing month reset based on start day
      const startDay = new Date(subData.start_date).getDate();
      const now = new Date();
      quotaStartDate = new Date(now.getFullYear(), now.getMonth(), startDay);
      if (now.getDate() < startDay) {
        quotaStartDate.setMonth(quotaStartDate.getMonth() - 1);
      }
      quotaStartDate.setHours(0, 0, 0, 0);
    } else {
      // Fallback: 1st of current month
      quotaStartDate = new Date();
      quotaStartDate.setDate(1);
      quotaStartDate.setHours(0, 0, 0, 0);
    }

    const quotaStartStr = quotaStartDate?.toISOString().split('T')[0];
    // trial orgs get a lifetime total (no date filter); paid orgs this billing month
    const countFrom = !useTotalForTrial && quotaStartStr ? quotaStartStr : null;

    // 3. All usage counts
    const c = await loadCounts(orgId, countFrom);

    return {
      planId,
      planName: plan.name || 'Free',
      status,
      maxContracts: plan.max_contracts || 0,
      maxCustomers: plan.max_customers || 0,
      maxTechnicians: plan.max_technicians || 0,
      maxTeamSeats: plan.max_team_seats || 0,
      maxQuotationsMonthly: plan.max_quotations_monthly || 0,
      maxInvoicesMonthly: plan.max_invoices_monthly || 0,
      maxInventory: plan.max_inventory || 0,
      currentContractCount: c.contractCount,
      currentCustomerCount: c.customerCount,
      currentTechnicianCount: c.technicianCount,
      currentTeamSeats: c.teamCount,
      currentQuotationsThisMonth: c.quotationsCount,
      currentInvoicesThisMonth: c.invoicesCount,
      currentInventoryCount: c.inventoryCount,
    };
  } catch (err) {
    console.error('Error fetching plan limits:', err);
    return null;
  }
}

export function usePlanLimits(orgId: string | null): PlanLimits {
  const [limits, setLimits] = useState<Omit<PlanLimits, 'isLoading' | 'refetch'>>({
    planId: null,
    planName: 'Free',
    status: 'inactive',
    maxContracts: 0,
    maxCustomers: 0,
    maxTechnicians: 0,
    maxTeamSeats: 0,
    maxQuotationsMonthly: 0,
    maxInvoicesMonthly: 0,
    maxInventory: 0,
    currentContractCount: 0,
    currentCustomerCount: 0,
    currentTechnicianCount: 0,
    currentTeamSeats: 0,
    currentQuotationsThisMonth: 0,
    currentInvoicesThisMonth: 0,
    currentInventoryCount: 0,
  });
  const [isLoading, setIsLoading] = useState(true);

  const fetchLimits = async (force = false) => {
    if (!orgId) return;
    setIsLoading(true);
    const result = await loadPlanLimitsShared(orgId, force);
    if (result) setLimits(result);
    setIsLoading(false);
  };

  useEffect(() => {
    if (orgId) fetchLimits();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);

  return { ...limits, isLoading, refetch: () => fetchLimits(true) };
}
