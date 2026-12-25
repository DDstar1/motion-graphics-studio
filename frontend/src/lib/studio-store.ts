import { create } from "zustand";
import type { User } from "@supabase/supabase-js";
import type { Project, ReferenceImage } from "@/lib/studio-model";
import type { ProjectSummary } from "@/lib/project-store";
import type { WalletBalance } from "@/lib/account-requests";
import type { StudioRoute } from "@/lib/studio-route";
import type { RenderUiState } from "@/components/clip-editor";

type Dialog =
  | "new"
  | "new-example"
  | "auth"
  | "upload"
  | "voice"
  | "reference-settings"
  | "help"
  | "settings"
  | "account"
  | "regenerate"
  | "full-story"
  | "rental-wallet"
  | "wallet"
  | "delete"
  | "split"
  | "project-references"
  | "ai-edit"
  | "video-enhance"
  | "describe"
  | null;

export type { Dialog };

type NoticeKind = "success" | "error";

interface StudioState {
  user: User | null;
  userId: string | null;
  authReady: boolean;

  projects: Project[];
  summaries: ProjectSummary[];

  route: StudioRoute;

  wallet: WalletBalance;

  references: ReferenceImage[];

  renders: Record<string, RenderUiState>;
  renderDurations: Record<string, number>;

  dialog: Dialog;

  notice: string;
  noticeKind: NoticeKind;
  noticeId: number;

  isMobile: boolean;
  mobileNav: boolean;

  ready: boolean;
}

interface StudioActions {
  setUser: (user: User | null) => void;
  setAuthReady: (ready: boolean) => void;
  setProjects: (fn: Project[] | ((prev: Project[]) => Project[])) => void;
  setSummaries: (fn: ProjectSummary[] | ((prev: ProjectSummary[]) => ProjectSummary[])) => void;
  setRoute: (route: StudioRoute) => void;
  setWallet: (wallet: WalletBalance) => void;
  setReferences: (fn: ReferenceImage[] | ((prev: ReferenceImage[]) => ReferenceImage[])) => void;
  setRenders: (fn: Record<string, RenderUiState> | ((prev: Record<string, RenderUiState>) => Record<string, RenderUiState>)) => void;
  setRenderDurations: (fn: Record<string, number> | ((prev: Record<string, number>) => Record<string, number>)) => void;
  setDialog: (dialog: Dialog) => void;
  notify: (message: string, kind?: NoticeKind) => void;
  setIsMobile: (mobile: boolean) => void;
  setMobileNav: (open: boolean) => void;
  setReady: (ready: boolean) => void;
}

const NOTICE_MS_SUCCESS = 10_000;
const NOTICE_MS_ERROR = 5 * 60_000;
let noticeTimer: ReturnType<typeof setTimeout> | undefined;

export const useStudioStore = create<StudioState & StudioActions>()((set) => ({
  user: null,
  userId: null,
  authReady: false,
  projects: [],
  summaries: [],
  route: { view: "projects" },
  wallet: { balance_cents: 0, reserved_cents: 0, free_generation: true, is_admin: false },
  references: [],
  renders: {},
  renderDurations: {},
  dialog: null,
  notice: "",
  noticeKind: "success",
  noticeId: 0,
  isMobile: false,
  mobileNav: false,
  ready: false,

  setUser: (user) => set({ user, userId: user?.id ?? null }),
  setAuthReady: (authReady) => set({ authReady }),
  setProjects: (fn) =>
    set((s) => ({ projects: typeof fn === "function" ? fn(s.projects) : fn })),
  setSummaries: (fn) =>
    set((s) => ({ summaries: typeof fn === "function" ? fn(s.summaries) : fn })),
  setRoute: (route) => set({ route }),
  setWallet: (wallet) => set({ wallet }),
  setReferences: (fn) =>
    set((s) => ({ references: typeof fn === "function" ? fn(s.references) : fn })),
  setRenders: (fn) =>
    set((s) => ({ renders: typeof fn === "function" ? fn(s.renders) : fn })),
  setRenderDurations: (fn) =>
    set((s) => ({ renderDurations: typeof fn === "function" ? fn(s.renderDurations) : fn })),
  setDialog: (dialog) => set({ dialog }),
  notify: (message, kind = "success") => {
    clearTimeout(noticeTimer);
    set((s) => ({ notice: message, noticeKind: kind, noticeId: s.noticeId + 1 }));
    noticeTimer = setTimeout(() => set({ notice: "" }), kind === "error" ? NOTICE_MS_ERROR : NOTICE_MS_SUCCESS);
  },
  setIsMobile: (isMobile) => set({ isMobile }),
  setMobileNav: (mobileNav) => set({ mobileNav }),
  setReady: (ready) => set({ ready }),
}));
