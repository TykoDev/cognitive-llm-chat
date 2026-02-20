import {
  ChangeDetectionStrategy,
  Component,
  computed,
  HostListener,
  inject,
  OnInit,
  signal,
} from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import {
  LlmService,
  MemoryEntryPayload,
  MemoryStatsPayload,
} from "../../services/llm.service";

@Component({
  selector: "app-memory-viewer",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="fixed inset-0 bg-black/60 z-50 flex items-center justify-center backdrop-blur-sm" (click)="close()">
      <div
        class="bg-[--bg-secondary] w-[1180px] h-[740px] rounded-xl shadow-2xl overflow-hidden border border-[--border-color] flex flex-col"
        (click)="$event.stopPropagation()"
      >
        <div class="h-16 border-b border-[--border-color] flex items-center justify-between px-6 bg-[--bg-secondary]">
          <div>
            <h3 class="text-lg font-semibold text-[--text-primary]">Memory</h3>
            <p class="text-xs text-[--text-tertiary]">RLM long-term memory management</p>
          </div>
          <div class="flex items-center gap-2">
            <button
              (click)="showSettings.set(!showSettings())"
              class="text-xs px-3 py-1.5 rounded border border-[--border-color] text-[--text-secondary] hover:bg-[--subtle-bg]"
              [class.bg-[--subtle-bg]]="showSettings()"
            >
              Settings
            </button>
            <button
              (click)="refreshAll()"
              class="text-xs px-3 py-1.5 rounded border border-[--border-color] text-[--text-secondary] hover:bg-[--subtle-bg]"
              [disabled]="isBusy()"
            >
              Refresh
            </button>
            <button
              (click)="close()"
              class="text-[--text-tertiary] hover:text-[--text-primary] transition-colors p-2 rounded-lg hover:bg-[--subtle-bg]"
            >
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path>
              </svg>
            </button>
          </div>
        </div>

        @if (showSettings()) {
          <div class="border-b border-[--border-color] p-4 bg-[--card-bg] grid grid-cols-2 gap-4">
             <div>
               <label class="text-xs text-[--text-secondary] block mb-1">Search Type</label>
               <select [(ngModel)]="searchType" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm">
                 <option value="hybrid">Hybrid (Semantic + Keyword)</option>
                 <option value="semantic">Semantic Only</option>
                 <option value="keyword">Keyword Only</option>
               </select>
             </div>
             <div>
               <label class="text-xs text-[--text-secondary] block mb-1">Max Results</label>
               <input [(ngModel)]="searchLimit" type="number" min="1" max="500" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm" />
             </div>
          </div>
        }

        <div class="flex-1 overflow-y-auto p-6 bg-[--body-bg]">
          <div class="space-y-5">
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-4">
                <div class="text-xs text-[--text-tertiary] uppercase">Total Knowledge Entries</div>
                <div class="text-3xl mt-2">{{ stats()?.totalMemories || 0 }}</div>
              </div>
              <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-4">
                <div class="text-xs text-[--text-tertiary] uppercase">Recent Events Log</div>
                <div class="text-3xl mt-2">{{ stats()?.recent24h || 0 }} / 24h</div>
                <div class="text-xs text-[--text-tertiary] mt-1">Auto-archiving enabled</div>
              </div>
              <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-4">
                <div class="text-xs text-[--text-tertiary] uppercase">Memory Utilization</div>
                <div class="text-3xl mt-2">{{ stats()?.storageHuman || '0 B' }}</div>
                <div class="text-xs text-[--text-tertiary] mt-1">avg importance {{ (stats()?.avgImportance || 0) | number:'1.2-2' }}</div>
              </div>
            </div>

            <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-3 flex gap-2">
              <input
                [(ngModel)]="searchQuery"
                (keydown.enter)="search()"
                class="flex-1 bg-[--search-input-bg] border border-[--border-color] rounded-md px-3 py-2 text-sm"
                placeholder="Search across all memory fragments..."
              />
              <button (click)="search()" class="px-3 py-2 rounded-md border border-[--border-color] text-sm hover:bg-[--subtle-bg]" [disabled]="isBusy()">
                Search
              </button>
              <button (click)="clearSearch()" class="px-3 py-2 rounded-md border border-[--border-color] text-sm hover:bg-[--subtle-bg]" [disabled]="isBusy()">
                Clear
              </button>
            </div>

            @if (error()) {
              <div class="bg-rose-500/10 border border-rose-500/30 rounded-md px-3 py-2 text-sm text-rose-300">{{ error() }}</div>
            }

            <div class="grid grid-cols-1 xl:grid-cols-[2fr,1fr] gap-4">
              <div class="space-y-3">
                <div class="flex items-center justify-between">
                  <div class="text-sm text-[--text-secondary] uppercase">All Memories</div>
                  <div class="text-xs text-[--text-tertiary]">{{ memories().length }} items</div>
                </div>

                @if (memories().length === 0 && !isBusy()) {
                  <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-6 text-sm text-[--text-tertiary]">
                    No memories found.
                  </div>
                }

                @for (memory of memories(); track memory.id) {
                  <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-4 space-y-2">
                    <div class="flex items-center justify-between gap-2">
                      <div class="flex items-center gap-2">
                        <span class="px-2 py-0.5 text-[10px] rounded border border-[--border-color] uppercase">{{ memory.memoryType }}</span>
                        <span class="text-xs text-[--text-tertiary]">{{ formatDate(memory.createdAt) }}</span>
                      </div>
                      <button (click)="remove(memory.id)" class="text-xs px-2 py-1 rounded border border-rose-500/50 text-rose-300 hover:bg-rose-500/10" [disabled]="isBusy()">
                        Remove
                      </button>
                    </div>
                    <div class="text-sm text-[--text-primary] whitespace-pre-wrap">{{ memory.content }}</div>
                    <div class="flex flex-wrap gap-1" *ngIf="memoryTags(memory).length > 0">
                      <span class="text-[10px] px-1.5 py-0.5 rounded bg-[--subtle-bg] border border-[--border-color]" *ngFor="let tag of memoryTags(memory)">
                        #{{ tag }}
                      </span>
                    </div>
                    <div class="text-xs text-[--text-tertiary]">
                      importance {{ memory.importance | number:'1.2-2' }} • accesses {{ memory.accessCount }}
                    </div>
                  </div>
                }
              </div>

              <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-4 space-y-3 h-fit">
                <div class="font-semibold">Add New Memory</div>

                <label class="text-xs text-[--text-secondary] block">
                  Content
                  <textarea [(ngModel)]="newContent" rows="5" class="mt-1 w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm" placeholder="What would you like to remember?"></textarea>
                </label>

                <label class="text-xs text-[--text-secondary] block">
                  Type
                  <select [(ngModel)]="newType" class="mt-1 w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm">
                    @for (type of memoryTypes(); track type) {
                      <option [value]="type">{{ type }}</option>
                    }
                  </select>
                </label>

                <label class="text-xs text-[--text-secondary] block">
                  Tags (comma separated)
                  <input [(ngModel)]="newTags" class="mt-1 w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm" placeholder="ai, python, research" />
                </label>

                <label class="text-xs text-[--text-secondary] block">
                  Importance (0-1)
                  <input [(ngModel)]="newImportance" type="number" min="0" max="1" step="0.05" class="mt-1 w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm" />
                </label>

                <button (click)="create()" [disabled]="isBusy() || !newContent.trim()" class="w-full px-3 py-2 rounded bg-[--button-primary-bg] hover:bg-[--button-primary-hover-bg] disabled:opacity-50 text-[--text-on-primary] text-sm font-semibold">
                  Save Memory
                </button>

                <div class="relative mt-2">
                  <div class="absolute inset-0 flex items-center" aria-hidden="true">
                    <div class="w-full border-t border-[--border-color]"></div>
                  </div>
                  <div class="relative flex justify-center">
                    <span class="bg-[--card-bg] px-2 text-[10px] text-[--text-tertiary] uppercase">Or Upload Files</span>
                  </div>
                </div>

                <input #fileInput multiple type="file" class="hidden" (change)="onFilebatchSelected($event)">
                <button (click)="fileInput.click()" [disabled]="isBusy()" class="w-full px-3 py-2 rounded border border-[--border-color] hover:bg-[--subtle-bg] disabled:opacity-50 text-[--text-secondary] text-sm font-semibold flex items-center justify-center gap-2">
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"></path></svg>
                  Batch Upload (Max 30)
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class MemoryViewerComponent implements OnInit {
  private llmService = inject(LlmService);

  memories = signal<MemoryEntryPayload[]>([]);
  stats = signal<MemoryStatsPayload | null>(null);
  isBusy = signal(false);
  error = signal<string | null>(null);

  searchQuery = "";
  newContent = "";
  newType = "knowledge";
  newTags = "";
  newImportance = 0.5;

  showSettings = signal(false);
  searchLimit = 200;
  searchType = "hybrid";

  memoryTypes = computed(() => {
    const fromStats = Object.keys(this.stats()?.byType || {});
    const defaults = [
      "knowledge",
      "progress",
      "general",
      "factual",
      "contextual",
      "code",
      "summary",
      "preference",
    ];
    return Array.from(new Set([...defaults, ...fromStats]));
  });

  @HostListener("document:keydown.escape")
  onEscapeKey() {
    this.close();
  }

  ngOnInit(): void {
    this.refreshAll();
  }

  close(): void {
    this.llmService.isMemoryOpen.set(false);
  }

  async refreshAll(): Promise<void> {
    this.isBusy.set(true);
    this.error.set(null);
    try {
      const [stats, memories] = await Promise.all([
        this.llmService.getMemoryStats(),
        this.llmService.listMemories({ limit: this.searchLimit }),
      ]);
      this.stats.set(stats);
      this.memories.set(memories);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.isBusy.set(false);
    }
  }

  async search(): Promise<void> {
    const query = this.searchQuery.trim();
    if (!query) {
      await this.refreshAll();
      return;
    }

    this.isBusy.set(true);
    this.error.set(null);
    try {
      const memories = await this.llmService.searchMemories(
        query,
        this.searchLimit,
      );
      this.memories.set(memories);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.isBusy.set(false);
    }
  }

  async clearSearch(): Promise<void> {
    this.searchQuery = "";
    await this.refreshAll();
  }

  async create(): Promise<void> {
    const content = this.newContent.trim();
    if (!content) return;

    this.isBusy.set(true);
    this.error.set(null);
    try {
      const tags = this.newTags
        .split(",")
        .map((tag) => tag.trim())
        .filter((tag) => tag.length > 0);

      await this.llmService.createMemory({
        content,
        memoryType: this.newType,
        importance: Math.max(0, Math.min(1, Number(this.newImportance || 0.5))),
        tags,
      });

      this.newContent = "";
      this.newTags = "";
      this.newImportance = 0.5;

      await this.refreshAll();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.isBusy.set(false);
    }
  }

  async remove(memoryId: string): Promise<void> {
    this.isBusy.set(true);
    this.error.set(null);
    try {
      await this.llmService.deleteMemory(memoryId);
      await this.refreshAll();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.isBusy.set(false);
    }
  }

  memoryTags(memory: MemoryEntryPayload): string[] {
    const metadata = memory.metadata || {};
    const tags = metadata["tags"];
    if (!Array.isArray(tags)) return [];
    return tags.map((tag) => String(tag)).filter((tag) => tag.length > 0);
  }

  formatDate(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "-";
    return date.toLocaleString();
  }

  async onFilebatchSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;

    const files = Array.from(input.files);
    input.value = "";

    if (files.length > 30) {
      this.error.set(`Batch limit is 30 files. You selected ${files.length}.`);
      return;
    }

    this.isBusy.set(true);
    this.error.set(null);

    try {
      let successCount = 0;
      for (const file of files) {
        if (file.type.startsWith("image/")) continue; // skip images for memory

        const content = await this.readFileAsText(file);
        if (!content.trim()) continue;

        const memoryType = this.guessMemoryType(file.name);
        await this.llmService.createMemory({
          content: `[File Upload] ${file.name}\n\n${content}`,
          memoryType,
          importance: 0.5,
          tags: ["upload", file.name.split(".").pop() || "unknown"],
        });
        successCount++;
      }
      if (successCount > 0) {
        await this.refreshAll();
      } else {
        this.error.set("No valid text files were uploaded.");
      }
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.isBusy.set(false);
    }
  }

  private readFileAsText(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target?.result as string || "");
      reader.onerror = (e) => reject(e);
      reader.readAsText(file);
    });
  }

  private guessMemoryType(filename: string): string {
    const ext = filename.split(".").pop()?.toLowerCase() || "";
    if (
      ["ts", "js", "py", "java", "go", "c", "cpp", "rs", "cs"].includes(ext)
    ) return "code";
    if (
      ["md", "txt", "html", "json", "yml", "yaml", "csv", "xml"].includes(ext)
    ) return "knowledge";
    return "general";
  }
}
