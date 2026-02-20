import {
  ChangeDetectionStrategy,
  Component,
  HostBinding,
  HostListener,
  inject,
  OnDestroy,
  OnInit,
  signal,
  computed,
} from "@angular/core";
import { Router, RouterModule } from "@angular/router";
import { LlmService } from "../../services/llm.service";
import { UserService } from "../../services/user.service";
import { CommonModule } from "@angular/common";
import { registerWebMCPTools, type WebMCPToolDescriptor } from "../../services/webmcp-hook";

@Component({
  selector: "app-sidebar",
  standalone: true,
  templateUrl: "./sidebar.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, RouterModule],
})
export class SidebarComponent implements OnInit, OnDestroy {
  private router = inject(Router);
  private llmService = inject(LlmService);
  private userService = inject(UserService);

  // Expose signals from service
  history = this.llmService.history;
  currentThreadId = this.llmService.currentThreadId;

  isProfileMenuOpen = signal(false);
  isLoggedIn = this.userService.isAuthenticated;
  currentUser = this.userService.currentUser;
  currentTheme = signal<"light" | "medium" | "dark">("dark");
  
  // Fallback avatar since we don't store it anymore
  avatarUrl = computed(() => `https://ui-avatars.com/api/?name=${this.currentUser()?.name || 'Guest'}`);

  // Resizing Logic
  sidebarWidth = signal(280);
  isResizing = signal(false);
  private webmcpCleanup: (() => void) | null = null;

  @HostBinding("style.width.px")
  get width() {
    return this.sidebarWidth();
  }

  @HostListener("window:mousemove", ["$event"])
  onMouseMove(event: MouseEvent) {
    if (!this.isResizing()) return;
    this.sidebarWidth.set(Math.max(0, event.clientX));
  }

  @HostListener("window:mouseup")
  stopResizing() {
    this.isResizing.set(false);
  }

  startResizing(event: MouseEvent) {
    this.isResizing.set(true);
    event.preventDefault();
  }

  constructor() {
    const tools: WebMCPToolDescriptor[] = [
      {
        name: "sidebar_get_state",
        description: "Get current sidebar state and thread metadata.",
        handler: () => ({
          sidebarWidth: this.sidebarWidth(),
          isResizing: this.isResizing(),
          currentThreadId: this.currentThreadId(),
          historyCount: this.history().length,
          currentTheme: this.currentTheme(),
        }),
      },
      {
        name: "sidebar_new_chat",
        description: "Start a new chat from the sidebar.",
        handler: () => {
          this.newChat();
          return { success: true, currentThreadId: this.currentThreadId() };
        },
      },
      {
        name: "sidebar_load_thread",
        description: "Load a thread from sidebar history.",
        inputSchema: {
          type: "object",
          properties: { threadId: { type: "string" } },
          required: ["threadId"],
        },
        handler: (args) => {
          const threadId = String(args?.["threadId"] ?? "").trim();
          if (!threadId) return { error: "threadId is required" };
          this.loadThread(threadId);
          return { success: true, threadId };
        },
      },
      {
        name: "sidebar_delete_thread",
        description: "Delete a thread from sidebar history.",
        inputSchema: {
          type: "object",
          properties: { threadId: { type: "string" } },
          required: ["threadId"],
        },
        handler: async (args) => {
          const threadId = String(args?.["threadId"] ?? "").trim();
          if (!threadId) return { error: "threadId is required" };
          await this.llmService.deleteThread(threadId);
          return { success: true, threadId };
        },
      },
      {
        name: "sidebar_open_system",
        description: "Open system popup from sidebar.",
        handler: () => {
          this.openSystem();
          return { success: true };
        },
      },
      {
        name: "sidebar_open_memory",
        description: "Open memory viewer from sidebar.",
        handler: () => {
          this.openMemory();
          return { success: true };
        },
      },
      {
        name: "sidebar_open_dgm",
        description: "Open DGM viewer from sidebar.",
        handler: () => {
          this.openDgm();
          return { success: true };
        },
      },
      {
        name: "sidebar_open_settings",
        description: "Open settings from sidebar.",
        handler: () => {
          this.openSettings();
          return { success: true };
        },
      },
      {
        name: "sidebar_set_theme",
        description: "Set UI theme from sidebar controls.",
        inputSchema: {
          type: "object",
          properties: {
            theme: {
              type: "string",
              enum: ["light", "medium", "dark"],
            },
          },
          required: ["theme"],
        },
        handler: (args) => {
          const theme = String(args?.["theme"] ?? "").trim();
          if (theme !== "light" && theme !== "medium" && theme !== "dark") {
            return { error: "theme must be one of light, medium, dark" };
          }
          this.setTheme(theme);
          return { success: true, theme };
        },
      },
    ];

    this.webmcpCleanup = registerWebMCPTools(tools);
  }

  ngOnInit(): void {
    this.setTheme("dark"); // Set initial theme
    this.userService.loadUser(); // Sync user data
  }

  ngOnDestroy(): void {
    this.webmcpCleanup?.();
    this.webmcpCleanup = null;
  }

  handleImageError(event: Event) {
    (event.target as HTMLImageElement).src =
      `https://ui-avatars.com/api/?name=${this.currentUser()?.name || "Guest"}`;
  }

  loadThread(id: string) {
    this.llmService.loadThread(id);
  }

  deleteThread(id: string, event: Event) {
    event.stopPropagation();
    this.llmService.deleteThread(id);
  }

  newChat() {
    this.llmService.startNewChat();
  }

  toggleProfileMenu(): void {
    this.isProfileMenuOpen.update((value) => !value);
  }

  login(): void {
    this.router.navigate(["/onboarding"]);
  }

  logout(): void {
    this.userService.clearSession();
    this.router.navigate(["/onboarding"]);
  }

  openSettings(): void {
    this.llmService.isSettingsOpen.set(true);
    this.isProfileMenuOpen.set(false); // Close profile menu
  }

  openSystem(): void {
    this.llmService.isMemoryOpen.set(false);
    this.llmService.isDgmOpen.set(false);
    this.llmService.isSystemOpen.set(true);
    this.isProfileMenuOpen.set(false);
  }

  openMemory(): void {
    this.llmService.isSystemOpen.set(false);
    this.llmService.isDgmOpen.set(false);
    this.llmService.isMemoryOpen.set(true);
    this.isProfileMenuOpen.set(false);
  }

  openDgm(): void {
    this.llmService.isSystemOpen.set(false);
    this.llmService.isMemoryOpen.set(false);
    this.llmService.isDgmOpen.set(true);
    this.isProfileMenuOpen.set(false);
  }

  setTheme(theme: "light" | "medium" | "dark"): void {
    this.currentTheme.set(theme);
    const root = document.documentElement;

    const themes = {
      light: {
        "--body-bg": "#F7FAFC",
        "--sidebar-bg": "#FFFFFF",
        "--chat-bubble-user-bg": "#8b5cf6",
        "--chat-bubble-model-bg": "#FFFFFF",
        "--chat-input-bg": "#FFFFFF",
        "--button-primary-bg": "#8b5cf6",
        "--button-primary-hover-bg": "#7c3aed",
        "--text-primary": "#1f2937",
        "--text-secondary": "#4b5563",
        "--text-tertiary": "#6b7280",
        "--text-on-primary": "#ffffff",
        "--border-color": "#e5e7eb",
        "--accent-color": "#8b5cf6",
        "--ring-color": "#a855f7",
        "--icon-color": "#6b7280",
        "--search-input-bg": "#F7FAFC",
        "--theme-toggle-bg": "#e5e7eb",
        "--theme-toggle-active-bg": "#8b5cf6",
        "--text-on-active-theme": "#ffffff",
        "--subtle-bg": "#f3f4f6",
        "--placeholder-text": "#9ca3af",
        "--disabled-bg": "#d1d5db",
      },
      medium: {
        "--body-bg": "#4A5568",
        "--sidebar-bg": "#2D3748",
        "--chat-bubble-user-bg": "#6366f1",
        "--chat-bubble-model-bg": "#2D3748",
        "--chat-input-bg": "#2D3748",
        "--button-primary-bg": "#6366f1",
        "--button-primary-hover-bg": "#4f46e5",
        "--text-primary": "#f9fafb",
        "--text-secondary": "#e5e7eb",
        "--text-tertiary": "#d1d5db",
        "--text-on-primary": "#ffffff",
        "--border-color": "rgba(75, 85, 99, 0.6)",
        "--accent-color": "#a5b4fc",
        "--ring-color": "#818cf8",
        "--icon-color": "#d1d5db",
        "--search-input-bg": "#4A5568",
        "--theme-toggle-bg": "#1F2937",
        "--theme-toggle-active-bg": "#6366f1",
        "--text-on-active-theme": "#ffffff",
        "--subtle-bg": "rgba(75, 85, 99, 0.5)",
        "--placeholder-text": "#9ca3af",
        "--disabled-bg": "#4b5563",
      },
      dark: {
        "--body-bg": "#201d24",
        "--sidebar-bg": "#2a2730",
        "--chat-bubble-user-bg": "rgba(139, 92, 246, 0.8)",
        "--chat-bubble-model-bg": "#2a2730",
        "--chat-input-bg": "#2a2730",
        "--button-primary-bg": "#4e2a57",
        "--button-primary-hover-bg": "#60346b",
        "--text-primary": "#e5e7eb",
        "--text-secondary": "#d1d5db",
        "--text-tertiary": "#9ca3af",
        "--text-on-primary": "#ffffff",
        "--border-color": "rgba(55, 65, 81, 0.6)",
        "--accent-color": "#c084fc",
        "--ring-color": "#a855f7",
        "--icon-color": "#9ca3af",
        "--search-input-bg": "#201d24",
        "--theme-toggle-bg": "rgba(17, 24, 39, 0.5)",
        "--theme-toggle-active-bg": "#8b5cf6",
        "--text-on-active-theme": "#ffffff",
        "--subtle-bg": "rgba(55, 65, 81, 0.5)",
        "--placeholder-text": "#6b7280",
        "--disabled-bg": "#4b5563",
      },
    };

    const selectedTheme = themes[theme];
    for (const [key, value] of Object.entries(selectedTheme)) {
      root.style.setProperty(key, value);
    }
  }
}
