/** Client API — même origine (proxy Vite en dev, IngressRoute en prod). */

export interface OrgSummary {
  id: string;
  name: string;
  legal_type: 'entreprise' | 'association' | 'particulier';
  plan: 'start' | 'relax' | 'pro' | null;
  status: 'pending' | 'active' | 'past_due' | 'canceled';
}

export interface Organization extends OrgSummary {
  siret: string | null;
  vat_number: string | null;
  billing_address: string | null;
  linked_domain: string | null;
}

export interface AdminOrganization extends Organization {
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  balance: number;
  members: string | null;
  created_at: string;
  onboarding_status: 'infos' | 'plan' | 'review' | 'contract' | 'payment' | 'done';
  contact_first_name: string | null;
  contact_last_name: string | null;
  contact_phone: string | null;
  validated_at: string | null;
  billing_interval: 'monthly' | 'annual';
  pricing_tier: 'standard' | 'asso';
  custom_price_id: string | null;
  proposals_per_month: number | null;
}

export interface OnboardingState {
  step: 'infos' | 'plan' | 'review' | 'contract' | 'payment' | 'done';
  organization: {
    id: string; name: string; plan: string | null; status: string;
    pricing_tier: 'standard' | 'asso'; billing_interval: 'monthly' | 'annual';
    contact_first_name: string | null; contact_last_name: string | null;
    cgv_accepted_at: string | null;
  } | null;
}

export interface StripeCustomer {
  id: string;
  name: string;
  email: string;
  linkedTo: string | null;
}

export interface AdminStats {
  mrr: number;
  activeSubs: number;
  monthlyRevenue: { month: string; amount: number }[];
  byPlan: { plan: string; count: number }[];
  statuses: { status: string; count: number }[];
  pendingTickets: number;
  lastPayments: { id: string; number: string | null; customer: string; amount: number; status: string; date: number }[];
}

export interface AdminDocument {
  id: string;
  type: string;
  filename: string;
  created_at: string;
  uploaded_by_name: string | null;
  requires_signature: number;
  signed_at: string | null;
  signature_name: string | null;
}

export interface Me {
  user: { id: string; email: string; name: string; admin: boolean };
  organizations: OrgSummary[];
  renewIn: number;
}

export interface CreditGrant {
  id: string;
  source: 'forfait' | 'pack' | 'geste_commercial';
  quantity: number;
  used: number;
  granted_at: string;
  expires_at: string;
}

export interface Ticket {
  id: string;
  title: string;
  description: string;
  status: 'en_attente' | 'valide' | 'refuse' | 'reporte' | 'a_confirmer' | 'annule' | 'termine';
  created_at: string;
  decided_at: string | null;
  completed_at: string | null;
  credit_consumed?: number;
  attachments?: number;
  created_by_name?: string | null;
}

export interface AdminTicket extends Ticket {
  organization_id: string;
  org_name: string;
  created_by_email: string | null;
  credit_grant_id: string | null;
  attachments: number;
}

export interface Proposal {
  id: string;
  batch_id: string;
  title: string;
  description: string;
  status: 'proposee' | 'acceptee' | 'refusee' | 'retiree';
  ticket_id: string | null;
  ticket_status: Ticket['status'] | null;
  created_at: string;
  decided_at: string | null;
}

export interface AdminProposals {
  proposals: Proposal[];
  limit: number;
  pending: number;
  available: number;
  balance: number;
}

export interface Invoice {
  id: string;
  number: string | null;
  status: string;
  amount: number;
  currency: string;
  date: number;
  pdf: string | null;
}

export interface Document {
  id: string;
  type: 'contrat' | 'contrat_signe' | 'cgv' | 'devis' | 'facture' | 'zip_offboarding' | 'autre';
  filename: string;
  created_at: string;
  requires_signature: number;
  signed_at: string | null;
}

export interface Message {
  id: string;
  sender: 'client' | 'admin';
  body: string;
  created_at: string;
}

export interface Conversation {
  id: string;
  name: string;
  last_body: string | null;
  last_at: string | null;
  last_sender: 'client' | 'admin' | null;
  unread: number;
  seen: boolean;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Session fermée côté serveur (401) : on prévient l'app pour revenir à la connexion. */
export const SESSION_LOST = 'zenix:session-lost';

function failure(status: number, message: string): ApiError {
  if (status === 401) window.dispatchEvent(new Event(SESSION_LOST));
  return new ApiError(status, message);
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    credentials: 'include',
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    ...options,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw failure(res.status, body.error || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  get:  <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body: unknown) =>
    request<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
  /** Upload multipart (le Content-Type est posé par le navigateur) */
  upload: async <T>(path: string, file: File, fields: Record<string, string> = {}): Promise<T> => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    form.append('file', file);
    const res = await fetch(`/api${path}`, { method: 'POST', credentials: 'include', body: form });
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      throw failure(res.status, body.error || `HTTP ${res.status}`);
    }
    return res.json() as Promise<T>;
  },
};
