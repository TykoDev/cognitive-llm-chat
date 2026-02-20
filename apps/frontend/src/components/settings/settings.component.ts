import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { LlmService } from "../../services/llm.service";
import { UserService } from "../../services/user.service";

@Component({
  selector: "app-settings",
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: "./settings.component.html",
  styleUrls: ["./settings.component.css"],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsComponent implements AfterViewInit {
  protected llmService = inject(LlmService);
  public userService = inject(UserService);

  isOpen = this.llmService.isSettingsOpen;
  enableTransitions = signal(false);
  isRefreshing = signal(false);
  saveError = signal<string | null>(null);

  // User Profile Signals
  email = computed(() =>
    this.userService.currentUser()?.email || "user@example.com"
  );
  displayName = computed(() => this.userService.currentUser()?.name || "");
  avatarUrl = computed(() =>
    `https://ui-avatars.com/api/?name=${this.displayName() || "User"}`
  );
  currentUser = this.userService.currentUser;

  // Model defaults — proxied from LlmService signals
  availableModels = this.llmService.availableModels;
  isLoadingModels = this.llmService.isLoadingModels;
  systemModelDefaults = this.llmService.systemModelDefaults;

  /** Models suitable for the Chat role (text output, no embedding) */
  chatModels = computed(() =>
    this.availableModels().filter((m) =>
      (m.outputModalities ?? []).includes("text") &&
      !(m.features ?? []).includes("embedding")
    )
  );

  /** Currently-selected chat model ID (from persisted defaults) */
  selectedChatModelId = computed(() => this.systemModelDefaults()?.chat ?? "");

  /** State: True if the selected chat model is not loaded in the available chat models */
  isSelectedChatModelMissing = computed(() => {
    const id = this.selectedChatModelId();
    if (!id) return false;
    return !this.chatModels().some((m) => m.id === id);
  });

  ngAfterViewInit() {
    setTimeout(() => this.enableTransitions.set(true), 100);
  }

  toggleSidebar() {
    this.isOpen.update((v) => !v);
  }

  handleImageError(event: Event) {
    (event.target as HTMLImageElement).src =
      `https://ui-avatars.com/api/?name=${this.displayName() || "User"}`;
  }

  async onChatModelChange(event: Event) {
    const id = (event.target as HTMLSelectElement).value;
    this.saveError.set(null);
    try {
      await this.llmService.updateSystemModelDefaults({ chat: id });
    } catch (e) {
      this.saveError.set(e instanceof Error ? e.message : "Failed to save");
    }
  }

  async onRefreshModels() {
    this.isRefreshing.set(true);
    this.saveError.set(null);
    try {
      await this.llmService.refreshModels();
    } finally {
      this.isRefreshing.set(false);
    }
  }
}
