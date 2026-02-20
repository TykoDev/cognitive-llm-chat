import { Component, inject } from "@angular/core";
import { SidebarComponent } from "../sidebar/sidebar.component";
import { ChatComponent } from "../chat/chat.component";
import { SettingsComponent } from "../settings/settings.component";
import { SystemPopupComponent } from "../system-popup/system-popup.component";
import { MemoryViewerComponent } from "../memory-viewer/memory-viewer.component";
import { DgmViewerComponent } from "../dgm-viewer/dgm-viewer.component";
import { LlmService } from "../../services/llm.service";

@Component({
  selector: "app-main-layout",
  standalone: true,
  imports: [
    SidebarComponent,
    ChatComponent,
    SettingsComponent,
    SystemPopupComponent,
    MemoryViewerComponent,
    DgmViewerComponent,
  ],
  template: `
    <div class="flex h-screen w-full font-sans text-[--text-primary]">
      <app-sidebar class="hidden md:flex flex-shrink-0 min-w-0"></app-sidebar>
      <div class="flex flex-1 flex-col bg-[--body-bg] overflow-hidden">
        <app-chat class="h-full w-full block"></app-chat>
      </div>
      <app-settings></app-settings>
      @if (llmService.isSystemOpen()) {
        <app-system-popup></app-system-popup>
      }
      @if (llmService.isMemoryOpen()) {
        <app-memory-viewer></app-memory-viewer>
      }
      @if (llmService.isDgmOpen()) {
        <app-dgm-viewer></app-dgm-viewer>
      }
    </div>
  `,
})
export class MainLayoutComponent {
  llmService = inject(LlmService);
}
