export type AudienceAccount = {
  id: string;
  email: string;
  name: string;
  provider: string;
  registeredAt: string;
  lastSeen: string | null;
  balanceCents: number | null;
  projects: number;
  videos: number;
  completed: number;
  hasActivity: boolean;
};
export type AudienceGeneration = {
  id: string;
  accountId: string;
  project: string;
  type: "video" | "operation";
  provider: string;
  model: string;
  action: string;
  status: string;
  createdAt: string;
};
export type AudienceData = {
  asOf: string;
  days: number;
  partial: boolean;
  warnings: string[];
  totals: {
    accounts: number;
    activeAccounts: number;
    creators: number;
    projects: number;
    videos: number;
    completed: number;
  };
  accounts: AudienceAccount[];
  generations: AudienceGeneration[];
  traffic: {
    startedAt: string | null;
    visitors: number;
    visits: number;
    partial: boolean;
    daily: { day: string; visits: number; visitors: number }[];
    latest: {
      firstAt: string;
      lastAt: string;
      page: string;
      referrer: string;
      device: string;
      accountId: string | null;
      visitor: string;
    }[];
  };
};
